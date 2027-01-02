// parse
// not yet: javascriptcore
// `let` and `yield` are names in sloppy code, and `await` in any script, also written with an escape (§13.1).
// JavaScriptCore refuses that in a pattern where the name stands for the property and the variable; without the escape
// it takes it.
// also: var{l\u0065t}=a
// also in strict code: var{\u0061wait}=a
// also: var{\u0079ield}=a
// also: var{l\u0065t=a}=a
// also: ({l\u0065t}=a)
// also: a={l\u0065t}=a
// also in strict code: a={aw\u0061it}=a
// also: for({l\u0065t}=a;;)a
// also in strict code: for({aw\u0061it}=a;;)a
// also in strict code: for({aw\u0061it}in a)a
// also in strict code: try{}catch({aw\u0061it}){}
// also: function a({yi\u0065ld}){}
// also in strict code: function a({a:{aw\u0061it}}){}
// also: ({l\u0065t})=>a
// also: function a({l\u0065t}){}
// also in strict code: function a({\u0061wait}){}
const f = ({ l\u0065t }) => 1;
/* v8, spidermonkey, test262:
is a program
javascriptcore:
is no program
*/
