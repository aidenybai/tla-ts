// parse
// not yet: javascriptcore
// A generator in an expression cannot be called `yield`, nor an async function `await` (§15.5, §15.8), and in a module nothing can be called `await`
// (§13.1.1). JavaScriptCore takes these names with an escape, and in a module `await` also without one, when the function is not async.
// also: (async function aw\u0061it(){})
// also: (async function*aw\u0061it(){})
// also: (async function*yi\u0065ld(){})
// also in strict code: (async function aw\u0061it(){})
// also in a module: (function await(){})
// also in a module: (function aw\u0061it(){})
// also in a module: (function*await(){})
// also: a=function*yi\u0065ld(){}
// also in a module: a=function await(){}
// also in a module: a=function*await(){}
(function* yi\u0065ld() {});
/* v8, spidermonkey, test262:
is no program
javascriptcore:
is a program
*/
