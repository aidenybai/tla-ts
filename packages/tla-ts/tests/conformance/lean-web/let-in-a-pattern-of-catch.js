// parse
// not yet: v8
// In sloppy code a parameter of `catch` can be called `let`, also inside of a pattern (§14.15.1, §13.1.1). V8 takes
// `catch (let)` and refuses the pattern.
// also: try{}catch([let]){}
// also: try{}catch({let}){}
// also: try{}catch({a:let}){}
// also: try{}catch({let=a}){}
// also: try{}catch([...let]){}
// also: try{}catch([l\u0065t]){}
try { } catch ([let]) { let; }
/* v8:
is no program
spidermonkey, javascriptcore, test262:
is a program
*/
