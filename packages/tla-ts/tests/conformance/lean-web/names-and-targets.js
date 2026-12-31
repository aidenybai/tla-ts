// Two sentences that are not quite so: where `await` and `async` are reserved (§12.7.2), and where a call is a target (§B.3.6). The grammars and the
// early error rules say what these print (docs/spec-issues/names-and-targets.md).
const parses = (text) => { try { Function(text); return true; } catch { return false; } };
log(parses("class A { static { await; } }"), parses("var await; await: ;"));
log(parses("for (async of []);"), parses("for ((async) of []);"), parses("for (async in {});"), parses("var async; async: ;"));
log(parses("f() = 1"), parses("f() += 1"), parses("f()++"), parses("for (f() of []);"));
log(parses("f() &&= 1"), parses("f() ||= 1"), parses("f() ??= 1"), parses("[f()] = []"), parses("({ a: f() } = {})"));
/* all:
false true
false true true true
true true true true
false false false false false
*/
