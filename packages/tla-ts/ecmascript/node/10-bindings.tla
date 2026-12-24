\* Node.js's native side: the bindings that its own JavaScript library gets from internalBinding(name). The library's files run as they are, as
\* scripts that the program has. NodeState is the part of the agent's state that is Node's.
NodeState(s) == WebState(s).node
SetNode(s, fields) == SetWebState(s, [node |-> fields @@ NodeState(s)])
NodeStop(binding, name) == Assert(FALSE, "tla-ts can't run Node's " \o WebText(binding) \o "." \o name \o " yet")
NodeStopFile(address) == Assert(FALSE, "tla-ts can't run a fetch of " \o WebText(address) \o ", which the program doesn't have yet")

\* The symbols that the native side shares with the library, which follow the well-known ones.
NodeSymbolStart == Len(WellKnownSymbolDescriptions)
NodeSymbolIndex == [name \in Range(NodeSymbolNames) |-> CHOOSE i \in DOMAIN NodeSymbolNames : NodeSymbolNames[i] = name]
NodeSymbol(name) == Sym(NodeSymbolStart + NodeSymbolIndex[name])

\* An object of a shape that the inventory has: [s, v].
NodeMake(s, family, path, key, shape) ==
  CASE shape.k = "value" -> [s |-> s, v |-> shape.v]
    [] shape.k = "function" -> NodeFunction(s, <<family, path>>, key, shape.length)
    [] shape.k = "symbol" -> [s |-> s, v |-> NodeSymbol(shape.name)]
    [] shape.k = "typed" -> NodeTyped(s, shape.name, shape.length)
    [] shape.k = "array" ->
         LET items == NodeItems(s, family, path, shape.items)
             list == CreateArrayFromList(items.s, items.list)
         IN [s |-> list.s, v |-> Val(list)]
    [] shape.k = "map" ->
         LET keys == NodeItems(s, family, path, [i \in DOMAIN shape.entries |-> shape.entries[i][1]])
             values == NodeItems(keys.s, family, path, [i \in DOMAIN shape.entries |-> shape.entries[i][2]])
         IN NodeMap(values.s, [i \in DOMAIN keys.list |-> <<keys.list[i], values.list[i]>>])
    [] shape.k = "own" -> NodeOwnValue(s, shape.name)
    [] shape.k = "class" -> NodeClass(s, family, path, key, shape)
    [] OTHER -> LET made == NodeMembers(s, family, "", shape.members) IN
                Alloc(made.s, WebFold(NodeGiveMember, MakeObject(IF shape.isBare THEN Null ELSE Intrinsic(s, "ObjectPrototype"), "ordinary", [none |-> TRUE]), made.pairs))
\* A member that can't be written has a third part, whether it can be configured.
NodeGiveMember(o, pair) == PutProp(o, pair[1], IF Len(pair) = 2 THEN DataDesc(pair[2], TRUE, TRUE, TRUE) ELSE DataDesc(pair[2], FALSE, TRUE, pair[3]))
NodeItems(s, family, path, items) ==
  LET Step(got, item) == LET made == NodeMake(got.s, family, path, EmptyStr, item) IN [s |-> made.s, list |-> Append(got.list, made.v)]
  IN WebFold(Step, [s |-> s, list |-> <<>>], items)
NodeMembers(s, family, prefix, members) ==
  LET Step(got, member) ==
        LET made == NodeMake(got.s, family, prefix \o NodeNameOf(member[1]), member[1], member[2])
        IN [s |-> made.s, pairs |-> Append(got.pairs, [member EXCEPT ![2] = made.v])]
  IN WebFold(Step, [s |-> s, pairs |-> <<>>], members)
NodeNameOf(key) == WebText(key.value)
NodeFunction(s, id, key, length) == LET made == CreateBuiltinFunction(s, id, length, key.value, Empty) IN [s |-> made.s, v |-> Val(made)]
NodeMap(s, pairs) ==
  LET entries == NodePairs(s, pairs)
      made == Construct(entries.s, Intrinsic(s, "Map"), <<entries.v>>, Intrinsic(s, "Map"))
  IN [s |-> made.s, v |-> Val(made)]
NodePairs(s, pairs) ==
  LET Step(got, pair) == LET one == CreateArrayFromList(got.s, pair) IN [s |-> one.s, list |-> Append(got.list, Val(one))]
      all == WebFold(Step, [s |-> s, list |-> <<>>], pairs)
      list == CreateArrayFromList(all.s, all.list)
  IN [s |-> list.s, v |-> Val(list)]
NodeClass(s, family, path, key, shape) ==
  LET f == Alloc(s, BuiltinObject(Intrinsic(s, "FunctionPrototype"), <<family, path>>, shape.length, key.value, TRUE, Empty, s.realmId))
      Step(got, member) ==
        LET inner == path \o "." \o NodeNameOf(member[1])
            made == IF member[2].k = "accessor" THEN NodeFunction(got.s, <<family, inner>>, member[1], 0) ELSE NodeMake(got.s, family, inner, member[1], member[2])
            setter == IF member[2].k = "accessor" THEN NodeFunction(made.s, <<family, inner \o "=">>, member[1], 1) ELSE made
        IN [s |-> setter.s, o |-> PutProp(got.o, member[1], IF member[2].k = "accessor" THEN AccessorDesc(made.v, setter.v, TRUE, TRUE) ELSE DataDesc(made.v, TRUE, TRUE, TRUE))]
      filled == WebFold(Step, [s |-> f.s, o |-> PutProp(MakeObject(Intrinsic(s, "ObjectPrototype"), "ordinary", [none |-> TRUE]), SV("constructor"), DataDesc(f.v, TRUE, FALSE, TRUE))], shape.methods)
      prototype == Alloc(filled.s, filled.o)
      own == NodeMembers(prototype.s, family, path \o ".", shape.statics)
  IN [s |-> SetO(own.s, f.v, WithDataProps(PutProp(O(own.s, f.v), SV("prototype"), DataDesc(prototype.v, TRUE, FALSE, FALSE)), own.pairs)), v |-> f.v]
NodeTyped(s, name, length) ==
  LET size == ElementSize(NodeTypeOf(name))
      buffer == StreamBuffer(s, ZeroBlock(length * size))
  IN StreamView(buffer.s, name, buffer.v, 0, length * size, size)
NodeTypeOf(name) ==
  CASE name = "Uint8Array" -> "uint8" [] name = "Int32Array" -> "int32" [] name = "Uint32Array" -> "uint32" [] name = "Float64Array" -> "float64"
    [] name = "BigInt64Array" -> "bigint64" [] name = "BigUint64Array" -> "biguint64"

\* internalBinding's own part, a binding's object, which the library asks for once.
NodeBinding(s, name) ==
  LET key == WebText(name.value) IN
  IF key \notin DOMAIN NodeShapes THEN NodeThrow(s, "Error", N("ERR_INVALID_MODULE"), N("No such binding: ") \o name.value)
  ELSE LET made == NodeMake(s, "WebNode_" \o key, "", EmptyStr, NodeShapes[key]) IN
       Ok(SetNode(made.s, [bindings |-> (key :> made.v) @@ NodeState(made.s).bindings]), made.v)
WebNodeHostBuiltin(s, f, m, this, a, nt) ==
  CASE m = "getInternalBinding" -> NodeBinding(s, a[1])
    [] m = "getLinkedBinding" -> NodeThrow(s, "Error", N("ERR_INVALID_MODULE"), N("No such binding: ") \o a[1].value)
    [] m = "process" -> Ok(s, this)
    [] m = "gc" -> NodeCollect(s, Arg(a, 1))

\* Errors that the native side makes, of a code (node_errors.h).
NodeError(s, class, code, message) ==
  LET made == Construct(s, Intrinsic(s, class), <<Str(message)>>, Intrinsic(s, class))
      coded == CreateDataProperty(made.s, Val(made), SV("code"), Str(code))
  IN [s |-> coded.s, v |-> Val(made)]
NodeThrow(s, class, code, message) == LET made == NodeError(s, class, code, message) IN ThrowValue(made.s, made.v)
NodeSet(s, object, key, v) == SetV(s, object, Str(key), v, object).s
NodeGive(s, object, pairs) == WebFold(LAMBDA state, pair : NodeSet(state, object, pair[1], pair[2]), s, pairs)
NodeRecord(s, pairs) == LET made == Alloc(s, WithDataProps(MakeObject(Intrinsic(s, "ObjectPrototype"), "ordinary", [none |-> TRUE]), pairs)) IN Ok(made.s, made.v)
NodeBare(s, pairs) == LET made == Alloc(s, WithDataProps(MakeObject(Null, "ordinary", [none |-> TRUE]), pairs)) IN Ok(made.s, made.v)
NodeListOf(s, units) == CreateArrayFromList(s, [i \in DOMAIN units |-> Str(units[i])])
NodeIsGiven(a, i) == Arg(a, i) # Undefined
NodeInt(v) == IF IsNumber(v) THEN NumToSmallInt(v.value) ELSE 0
NodeIsTrue(v) == v = True

\* The arrays of numbers that a binding shares with the library.
NodeField(s, binding, name) == LET o == O(s, NodeState(s).bindings[binding]) IN o.props[NamedBucket][Str(name)].value
NodeRead(s, field, i) == TypedArrayGetElement(s, field, NumFromInt(i)).value
NodeReadInt(s, field, i) == NumToSmallInt(NodeRead(s, field, i))
NodeWrite(s, field, i, number) == TypedArrayStore(s, field, NumFromInt(i), Num(number))
NodeWriteInt(s, field, i, n) == NodeWrite(s, field, i, NumFromInt(n))
