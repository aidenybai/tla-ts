// mode: strict
// not yet: spidermonkey
// SpiderMonkey makes the properties of a function when they are asked for, and their order is that of the asking. The
// standard makes them in one order (§10.2.10, §10.2.9, §10.2.5).
log(Reflect.ownKeys(function (a) { }));
/* v8, javascriptcore, test262:
array{ 0: "length" 1: "name" 2: "prototype" length-e-c: 3 }
spidermonkey:
array{ 0: "prototype" 1: "length" 2: "name" length-e-c: 3 }
*/
