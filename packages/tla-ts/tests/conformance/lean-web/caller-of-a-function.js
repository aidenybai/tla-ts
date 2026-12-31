// A function that is not strict and that is being called says who called it, and with what. By the standard it has no properties for that
// (§10.2.4), and those of Function.prototype throw (§10.2.4.1), whatever function they are asked for.
const attempt = (run) => { try { return run(); } catch (error) { return error.name; } };
function asked() { return [asked.caller === caller, asked.arguments?.length]; }
function caller() { return asked(1, 2); }
log('called', attempt(() => caller().join()));
log('not called', attempt(() => String(asked.caller)), attempt(() => String(asked.arguments)));
// Not a strict function that called it. All look past `call` and `apply`, and only SpiderMonkey past any function that is built in.
const strict = () => { 'use strict'; return asked(); };
function who() { return who.caller; }
log('by others', attempt(() => { 'use strict'; return String(who()); }), attempt(() => String([0].map(who)[0])), attempt(() => strict().join()));
function through() { return [who.call(), who.apply(), Reflect.apply(who, undefined, [])].map((f) => f === through); }
log('through others', attempt(() => through().join()));
// Strict functions, and those that no standard ever let have them, throw everywhere.
function careful() { 'use strict'; }
log('of others', [careful, () => 1, { method() { } }.method, async function () { }, function* () { }].map((f) => attempt(() => String(f.caller))).join());
log('own', ['caller', 'arguments'].map((name) => Object.hasOwn(asked, name)).join());
// The object for the arguments is new each time, and never that of `arguments`.
function twice(a) { const [x, y] = [twice.arguments, twice.arguments]; return [x === y, x === arguments, x.callee === twice, Object.keys(x).join(), x[Symbol.iterator] === [][Symbol.iterator]]; }
log('arguments', attempt(() => twice(1, 2).join()));
// Setting them does nothing.
log('set', attempt(() => { 'use strict'; asked.caller = 1; asked.arguments = 1; return 'nothing'; }), attempt(() => { 'use strict'; careful.caller = 1; }));
const names = ['caller', 'arguments'].flatMap((name) => { const { get, set } = Object.getOwnPropertyDescriptor(Function.prototype, name); return [get.name, get.length, set.name, set.length]; });
log('functions', names.join());
/* v8, javascriptcore:
"called" "true,2"
"not called" "null" "null"
"by others" "null" "null" "false,0"
"through others" "true,true,true"
"of others" "TypeError,TypeError,TypeError,TypeError,TypeError"
"own" "false,false"
"arguments" "false,false,true,0,1,true"
"set" "nothing" "TypeError"
"functions" "get caller,0,set caller,1,get arguments,0,set arguments,1"
spidermonkey:
"called" "true,2"
"not called" "null" "null"
"by others" "null" "() => String([0].map(who)[0])" "false,0"
"through others" "true,true,true"
"of others" "TypeError,TypeError,TypeError,TypeError,TypeError"
"own" "false,false"
"arguments" "false,false,true,0,1,true"
"set" "nothing" "TypeError"
"functions" "get caller,0,set caller,1,get arguments,0,set arguments,1"
test262:
"called" "true,2"
"not called" "null" "null"
"by others" "null" "() => String([0].map(who)[0])" "false,0"
"through others" "true,true,true"
"of others" "TypeError,TypeError,TypeError,TypeError,TypeError"
"own" "true,true"
"arguments" "false,false,true,0,1,true"
"set" "nothing" "TypeError"
"functions" ",0,,0,,0,,0"
*/
