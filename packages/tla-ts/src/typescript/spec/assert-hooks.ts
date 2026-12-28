import { STACK_HEADER } from "./stack-header";
import { getStreamCall } from "./stream";

const getAssertCall = (name: string, operator: string) =>
  String.raw`  IF ${getStreamCall(name)} THEN HostMethod(s, N("${name}"), 1, TRUE, N("process.nextTick"), "nextTick", N("${name}")) ELSE
  IF id = <<"Module", "nextTick">> /\ O(s, f).slots.data = N("${name}") THEN ${operator}(s, OrdinaryGetOwnProperty(O(s, Arg(args, 3)), SV("0")).value) ELSE`;

export const ASSERT_BUILTINS = `${getAssertCall("unreadMessage", "LeaveMessageUnread")}\n${getAssertCall("stackHeader", "KeepStackHeader")}`;

export const ASSERT_CONFIG = "CONSTANT StackHeader <- AssertStackHeader";

export const ASSERT_DEFINITIONS = [
  {
    name: "LeaveMessageUnread",
    arity: 2,
    text: String.raw`LeaveMessageUnread(s, error) ==
  Ok(SetO(s, error, [DropProp(O(s, error), SV("message")) EXCEPT !.slots = [hostMessage |-> TRUE] @@ @]), Undefined)`,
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
