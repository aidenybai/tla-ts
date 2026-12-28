export const STACK_HEADER = `StackHeader(s, error, t) ==
  IF t.realm # 1 \\/ s.realmId # 1 THEN Assert(FALSE, "tla-ts can't read the stack of an error of another realm as Node writes it") ELSE
  LET e == Get(s, Intrinsic(s, "GlobalObject"), SV("Error")) IN IF IsAbrupt(e) THEN e ELSE
  LET p == CASE IsNullish(Val(e)) -> Ok(e.s, Undefined)
              [] IsObject(Val(e)) -> Get(e.s, Val(e), SV("prepareStackTrace"))
              [] OTHER -> Assert(FALSE, "tla-ts can't read prepareStackTrace of a global Error that isn't an object") IN
  IF IsAbrupt(p) THEN p ELSE
  LET q == Get(p.s, Intrinsic(p.s, "Error"), SV("prepareStackTrace")) IN IF IsAbrupt(q) THEN q ELSE
  IF IsCallable(q.s, Val(p)) \\/ IsCallable(q.s, Val(q)) THEN Assert(FALSE, "tla-ts can't run a program's Error.prepareStackTrace") ELSE
  IF ProxyOnChain(q.s, error) THEN Assert(FALSE, "tla-ts can't ask a proxy whether an error is one of Node's") ELSE
  ErrorBuiltin(q.s, Undefined, "toString", error, <<>>, Undefined)`;
