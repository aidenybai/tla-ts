// parse
// not yet: javascriptcore
// In a generator the head of an arrow function cannot have `yield` in it (§15.3.1), nor a name that is written so with an escape (§13.1.1).
// JavaScriptCore takes both when the arrow function is in the head of another one.
// also: function*a(){(b=([yield])=>1)=>1}
// also: function*a(){(b=(c=yield)=>1)=>1}
// also: function*a(){(b=({[yield]:c})=>1)=>1}
// also: function*a(){(b=async(yield)=>1)=>1}
// also: function*a(){(b=(yi\u0065ld)=>1)=>1}
// also: function*a(){([b=(yield)=>1])=>1}
// also: function*a(){async(b=(yield)=>1)=>1}
// also: async function*a(){(b=(yield)=>1)=>1}
function* g() { (x = (yield) => 1) => 1; }
/* v8, spidermonkey, test262:
is no program
javascriptcore:
is a program
*/
