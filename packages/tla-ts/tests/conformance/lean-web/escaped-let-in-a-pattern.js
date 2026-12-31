// parse
// not yet: javascriptcore
// `let` and `const` cannot declare a variable that is called `let`, not even with an escape (§14.3.1.1). JavaScriptCore takes that inside of a
// pattern, but for `{ l\u0065t }`.
// also: let{a:l\u0065t}=b
// also: let[...l\u0065t]=a
// also: let[l\u0065t=a]=b
// also: const[l\u0065t]=a
// also: let{...l\u0065t}=a
// also: const{...l\u0065t}=a
// also: for(let[l\u0065t]of a);
// also: for(let[l\u0065t]=a;;)a
let [l\u0065t] = a;
/* v8, spidermonkey, test262:
is no program
javascriptcore:
is a program
*/
