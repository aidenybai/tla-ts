import { STACK_HEADER } from "./stack-header";

export const ASSERT_BUILTINS = String.raw`  IF id = <<"Module", "getBuiltinModule">> /\ HookName(s, args) = N("tla-ts:unreadMessage") THEN LeaveMessageUnread(s, AssertHookError(s, args)) ELSE
  IF id = <<"Module", "getBuiltinModule">> /\ HookName(s, args) = N("tla-ts:stackHeader") THEN KeepStackHeader(s, AssertHookError(s, args)) ELSE`;

export const ASSERT_CONFIG = "CONSTANT StackHeader <- AssertStackHeader";

export const HOOK_NAME = {
  name: "HookName",
  arity: 2,
  text: String.raw`HookName(s, args) ==
  LET name == OrdinaryGetOwnProperty(O(s, Arg(args, 3)), SV("0")) IN
  IF name = Absent \/ ~IsString(name.value) THEN <<>> ELSE name.value.value`,
};

export const ASSERT_DEFINITIONS = [
  {
    name: "AssertHookError",
    arity: 2,
    text: String.raw`AssertHookError(s, args) == OrdinaryGetOwnProperty(O(s, Arg(args, 3)), SV("1")).value`,
  },
  {
    name: "LeaveMessageUnread",
    arity: 2,
    text: String.raw`LeaveMessageUnread(s, error) ==
  Ok(SetO(s, error, [O(s, error) EXCEPT !.slots = [hostMessage |-> TRUE] @@ @]), Undefined)`,
  },
  {
    name: "KeepStackHeader",
    arity: 2,
    text: String.raw`KeepStackHeader(s, error) ==
  LET header == ErrorBuiltin(s, Undefined, "toString", error, <<>>, Undefined) IN
  IF IsAbrupt(header) THEN header
  ELSE Ok(SetO(header.s, error, [O(header.s, error) EXCEPT !.slots.trace = [header |-> Val(header)] @@ @]), Undefined)`,
  },
  {
    name: "AssertStackHeader",
    arity: 3,
    text: STACK_HEADER.replace("StackHeader(", "AssertStackHeader(").replace(
      "  ErrorBuiltin(q.s,",
      String.raw`  IF "header" \in DOMAIN t THEN Ok(q.s, t.header) ELSE
  ErrorBuiltin(q.s,`,
    ),
  },
];
