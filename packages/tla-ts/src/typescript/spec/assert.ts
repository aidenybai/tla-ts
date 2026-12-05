export const ASSERT_NAMES = ["ok", "strictEqual", "strict", "equal"];

export const ASSERT_DEFINITIONS = [
  `AssertFunction(s, name, length, method) ==
  LET target == Alloc(s, BuiltinObject(Intrinsic(s, "FunctionPrototype"), <<"Module", "hostStop">>, length, name, TRUE, N("assert"), s.realmId))
  IN StoppingProxy(target.s, target.v, N("assert"), <<[trap |-> SV("get"), method |-> "assertGet"],
                                                        [trap |-> SV("apply"), method |-> method],
                                                        [trap |-> SV("getPrototypeOf"), method |-> "assertPrototype"],
                                                        [trap |-> SV("getOwnPropertyDescriptor"), method |-> "assertDescriptor"]>>)`,
  `AssertProperties(s, target, ok, equal, strictEqual, strict) ==
  LET withOk == CreateDataProperty(s, target, SV("ok"), ok)
      withEqual == CreateDataProperty(withOk.s, target, SV("equal"), equal)
      withStrictEqual == CreateDataProperty(withEqual.s, target, SV("strictEqual"), strictEqual)
  IN CreateDataProperty(withStrictEqual.s, target, SV("strict"), strict).s`,
  `AssertModule(s, isStrict) ==
  IF -5 \\in DOMAIN s.required THEN
    LET module == Get(s, s.required[-5].module, SV("exports")) IN
    IF IsAbrupt(module) \\/ ~isStrict THEN module ELSE Get(module.s, Val(module), SV("strict"))
  ELSE IF \\E key \\in {SV("AssertionError"), SV("ok"), SV("fail"), SV("equal"), SV("notEqual"), SV("deepEqual"),
                           SV("notDeepEqual"), SV("deepStrictEqual"), SV("notDeepStrictEqual"), SV("strictEqual"),
                           SV("notStrictEqual"), SV("partialDeepStrictEqual"), SV("match"), SV("doesNotMatch"),
                           SV("throws"), SV("rejects"), SV("doesNotThrow"), SV("doesNotReject"), SV("ifError"),
                           SV("strict"), SV("Assert")} :
               OrdinaryGetOwnProperty(O(s, Intrinsic(s, "FunctionPrototype")), key) # Absent
               \\/ ~NoneOnChain(s, O(s, Intrinsic(s, "FunctionPrototype")).proto, key)
       THEN HostStop(N("assert prototype initialization"))
  ELSE LET ok == AssertFunction(s, N("ok"), 0, "assertOk")
           equal == AssertFunction(ok.s, N("equal"), 2, "assertEqual")
           strictEqual == AssertFunction(equal.s, N("strictEqual"), 2, "assertStrictEqual")
           assertion == AssertFunction(strictEqual.s, N("assert"), 0, "assertOk")
           strict == AssertFunction(assertion.s, N("strict"), 0, "assertOk")
           regular == AssertProperties(strict.s, O(strict.s, Val(assertion)).slots.target, Val(ok), Val(equal), Val(strictEqual), Val(strict))
           properties == AssertProperties(regular, O(regular, Val(strict)).slots.target, Val(ok), Val(strictEqual), Val(strictEqual), Val(strict))
           held == HoldModule(properties, -5, Val(assertion))
       IN Ok(held.s, IF isStrict THEN Val(strict) ELSE Val(assertion))`,
  `AssertOk(s, args) ==
  IF ToBooleanValue(Arg(args, 1)) THEN Ok(s, Undefined) ELSE HostStop(N("assertion failure"))`,
  `AssertStrictEqual(s, args) ==
  IF Len(args) < 2 THEN HostStop(N("assert.strictEqual arguments")) ELSE
  IF SameValue(args[1], args[2]) THEN Ok(s, Undefined) ELSE HostStop(N("assertion failure"))`,
  `AssertEqual(s, args) ==
  IF Len(args) < 2 THEN HostStop(N("assert.equal arguments")) ELSE
  LET actual == args[1]
      expected == args[2]
      result == IsLooselyEqual(s, actual, expected)
  IN IF IsAbrupt(result) THEN result
     ELSE IF Val(result) = True \\/ (IsNumber(actual) /\\ IsNumber(expected) /\\ NumIsNaN(actual.value) /\\ NumIsNaN(expected.value))
     THEN Ok(result.s, Undefined) ELSE HostStop(N("assertion failure"))`,
];

export const ASSERT_DISPATCH = `
    [] m = "assertPrototype" -> GetPrototypeOf(s, Arg(args, 1))
    [] m = "assertDescriptor" ->
         IF Arg(args, 2) \\notin {SV("name"), SV("length")} THEN HostStop(N("assert descriptor"))
         ELSE FromPropertyDescriptor(s, OrdinaryGetOwnProperty(O(s, Arg(args, 1)), Arg(args, 2)))
    [] m = "assertGet" ->
         IF Arg(args, 2) \\in {SV("name"), SV("length"), SV("call"), SV("apply"), SV("bind")}
            \\/ (Arg(args, 2) \\in {SV("ok"), SV("strictEqual"), SV("strict"), SV("equal")}
                /\\ OrdinaryGetOwnProperty(O(s, Arg(args, 1)), Arg(args, 2)) # Absent)
         THEN GetV(s, Arg(args, 1), Arg(args, 2), Arg(args, 3)) ELSE HostStop(N("assert"))
    [] m \\in {"assertOk", "assertEqual", "assertStrictEqual"} ->
         LET list == CreateListFromArrayLike(s, Arg(args, 3), "all") IN
         IF IsAbrupt(list) THEN list ELSE
         CASE m = "assertOk" -> AssertOk(list.s, Val(list))
           [] m = "assertEqual" -> AssertEqual(list.s, Val(list))
           [] OTHER -> AssertStrictEqual(list.s, Val(list))`;
