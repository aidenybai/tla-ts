// What the `caller` of a function is where something else than a function of the program that is not strict stands in between: a function that is
// built in, `eval`, a generator, an async function, or the code of a class that is in no method.
let got;
function put() { got = put.caller; return 1; }
const at = (what, run) => { got = undefined; try { run(); } catch { } log(what, got === null ? 'null' : got === run ? 'it' : got === undefined ? 'none' : got.name || 'another'); };
const having = (key) => Object.defineProperty({}, key, { get: put });
const failing = (run) => { try { run(); } catch { } };
at('eval', function () { eval('put()'); });
at('eval as a function', function () { (0, eval)('put()'); });
at('generator', function () { (function* numbers() { put(); })().next(); });
at('async', function () { (async function later() { put(); })(); });
at('arrow in a generator', function () { (function* () { (() => put())(); })().next(); });
at('constructor', function () { new (class { constructor() { put(); } })(); });
at('field', function () { new (class Fields { x = put(); })(); });
at('static field', function () { (class { static x = put(); }); });
at('static block', function () { (class { static { put(); } }); });
at('computed key', function () { (class { [put()] = 1; }); });
at('push', function () { [].push.call(having('length'), 1); });
at('shift', function () { [].shift.call(having('length')); });
at('forEach', function () { [1].forEach(put); });
at('flatMap', function () { [1].flatMap(put); });
at('JSON.stringify', function () { JSON.stringify({ toJSON: put }); });
at('JSON.parse', function () { JSON.parse('1', put); });
at('Object.defineProperty', function () { Object.defineProperty({}, 'x', having('value')); });
at('Object.create', function () { Object.create(null, { x: having('value') }); });
at('String', function () { String({ toString: put }); });
at('BigInt', function () { failing(() => 1); BigInt({ valueOf: put }); });
at('replace', function () { 'a'.replace('a', put); });
at('then', function () { new Promise((resolve) => resolve(having('then'))); });
at('executor', function () { new Promise(put); });
at('Reflect.construct', function () { Reflect.construct(put, []); });
at('bound', function () { put.bind()(); });
at('getter', function () { having('x').x; });
at('trap', function () { new Proxy({}, { get: put }).x; });
at('conversion', function () { +{ valueOf: put }; });
at('hasInstance', function () { ({}) instanceof { [Symbol.hasInstance]: put }; });
at('elements', function () { const [a] = Object.defineProperty([1], 0, { get: put }); });
at('next of a helper', function () { Iterator.prototype.map.call({ next: put }, (x) => x).next(); });
at('next of a wrapper', function () { Iterator.from({ next: put }).next(); });
/* v8:
"eval" "it"
"eval as a function" "it"
"generator" "numbers"
"async" "later"
"arrow in a generator" "another"
"constructor" "null"
"field" "null"
"static field" "null"
"static block" "null"
"computed key" "it"
"push" "it"
"shift" "null"
"forEach" "null"
"flatMap" "null"
"JSON.stringify" "it"
"JSON.parse" "it"
"Object.defineProperty" "it"
"Object.create" "null"
"String" "null"
"BigInt" "it"
"replace" "null"
"then" "another"
"executor" "null"
"Reflect.construct" "it"
"bound" "it"
"getter" "it"
"trap" "it"
"conversion" "it"
"hasInstance" "it"
"elements" "null"
"next of a helper" "null"
"next of a wrapper" "null"
spidermonkey, test262:
"eval" "it"
"eval as a function" "it"
"generator" "null"
"async" "null"
"arrow in a generator" "another"
"constructor" "null"
"field" "null"
"static field" "null"
"static block" "null"
"computed key" "it"
"push" "it"
"shift" "it"
"forEach" "it"
"flatMap" "it"
"JSON.stringify" "it"
"JSON.parse" "it"
"Object.defineProperty" "it"
"Object.create" "it"
"String" "it"
"BigInt" "it"
"replace" "it"
"then" "another"
"executor" "it"
"Reflect.construct" "it"
"bound" "it"
"getter" "it"
"trap" "it"
"conversion" "it"
"hasInstance" "it"
"elements" "it"
"next of a helper" "it"
"next of a wrapper" "it"
javascriptcore:
"eval" "null"
"eval as a function" "null"
"generator" "null"
"async" "null"
"arrow in a generator" "another"
"constructor" "null"
"field" "Fields"
"static field" "it"
"static block" "null"
"computed key" "it"
"push" "null"
"shift" "null"
"forEach" "null"
"flatMap" "it"
"JSON.stringify" "null"
"JSON.parse" "null"
"Object.defineProperty" "null"
"Object.create" "null"
"String" "null"
"BigInt" "null"
"replace" "null"
"then" "another"
"executor" "null"
"Reflect.construct" "it"
"bound" "it"
"getter" "it"
"trap" "it"
"conversion" "it"
"hasInstance" "it"
"elements" "it"
"next of a helper" "null"
"next of a wrapper" "it"
*/
