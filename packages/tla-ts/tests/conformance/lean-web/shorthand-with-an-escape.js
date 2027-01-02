// parse
// not yet: javascriptcore
// `{ a }` stands for a variable, whose name cannot be a reserved word, not even with an escape (§13.1.1). JavaScriptCore takes such a word there, and
// also `yield` and `await` where they are no names, unless the object literal is a pattern.
// also: ({\u0065num})
// also: ({n\u0075ll})
// also: a={\u0069f}
// also in strict code: a={\u0069f}
// also in a module: a={\u0069f}
// also in strict code: a={l\u0065t}
// also in strict code: a={yi\u0065ld}
// also: function*a(){({yi\u0065ld})}
// also: async function a(){({aw\u0061it})}
// also in strict code: ({yi\u0065ld})
// also in strict code: ({l\u0065t})
// also in strict code: ({st\u0061tic})
// also in a module: ({aw\u0061it})
({ \u0074his });
/* v8, spidermonkey, test262:
is no program
javascriptcore:
is a program
*/
