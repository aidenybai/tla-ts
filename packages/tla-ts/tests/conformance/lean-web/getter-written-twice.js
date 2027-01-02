// mode: strict
// not yet: javascriptcore
// A property keeps its place when it is written again (§13.2.5.6). In JavaScriptCore a getter moves.
log({ get a() { }, b: 1, get a() { } });
/* v8, spidermonkey, test262:
{ a: get b: 1 }
javascriptcore:
{ b: 1 a: get }
*/
