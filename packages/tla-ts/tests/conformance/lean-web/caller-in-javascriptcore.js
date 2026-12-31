// not yet: javascriptcore
// Where JavaScriptCore finds another caller than the steps here, and how it describes the object with the arguments.
// *callee* of `f.arguments`: the descriptor says that it can be enumerated, and so does `Object.entries`. `Object.keys` of the same object leaves
// it out. A function with a parameter that has a default does not do so.
function described(a) {
  const x = described.arguments;
  return [Object.getOwnPropertyDescriptor(x, 'callee').enumerable, Object.keys(x).length, Object.entries(x).length].join();
}
function withDefault(a = 1) { return Object.getOwnPropertyDescriptor(withDefault.arguments, 'callee').enumerable; }
log('callee', described(7), withDefault(7));
// Whether the caller is found through a built-in function that is called by another one, and through the same function called directly.
function construct() {
  function Made() { this.is = Made.caller === null ? 'nobody' : 'somebody'; }
  return [Reflect.construct.call(null, Made, []).is, Reflect.construct(Made, []).is].join();
}
function apply() {
  const answers = [];
  function asks() { answers.push(asks.caller === null ? 'nobody' : 'somebody'); return 0; }
  const list = Object.defineProperty({}, 'length', { get: asks });
  Reflect.apply(Function.prototype.apply, () => 1, [null, list]);
  (() => 1).apply(null, list);
  return answers.join();
}
function instance() {
  let answer;
  function asks() { answer = asks.caller === null ? 'nobody' : 'somebody'; return Object.prototype; }
  const target = Object.defineProperty(() => 1, 'prototype', { get: asks });
  Function.prototype[Symbol.hasInstance].call(target, {});
  const called = answer;
  ({}) instanceof target;
  return [called, answer].join();
}
log('through others', construct(), apply(), instance());
// An async function that waits for a promise asks for its *"constructor"*.
function waits() {
  let answer;
  function asks() { answer = asks.caller === null ? 'nobody' : 'somebody'; return Promise; }
  const promise = Object.defineProperty(Promise.resolve(), 'constructor', { get: asks });
  (async function () { await promise; })();
  return answer;
}
log('await', waits());
/* v8:
"callee" "false,1,1" false
"through others" "somebody,somebody" "somebody,somebody" "nobody,nobody"
"await" "somebody"
spidermonkey, test262:
"callee" "false,1,1" false
"through others" "somebody,somebody" "somebody,somebody" "somebody,somebody"
"await" "nobody"
javascriptcore:
"callee" "true,1,2" false
"through others" "nobody,somebody" "nobody,somebody" "nobody,somebody"
"await" "somebody"
*/
