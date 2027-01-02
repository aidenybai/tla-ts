// What a `switch` and an array pattern end with is what is returned (docs/spec-issues/returned-completion-records.md).
function f() { switch (1) { case 1: return "out of the switch"; } return "after it"; }
log(f());
function g() { for (;;) { switch (1) { case 1: break; } return "a break of the switch only"; } }
log(g());
const closes = { [Symbol.iterator]() { return { next() { return { value: 1, done: false }; }, return() { log("closed"); return {}; } }; } };
let a;
try { [{ set x(_) { throw "from a setter"; } }.x] = closes; } catch (e) { log(e); }
[a] = closes;
[,] = closes;
log(a, ([...a] = "ab").length);
/* all:
"out of the switch"
"a break of the switch only"
"closed"
"from a setter"
"closed"
"closed"
1 2
*/
