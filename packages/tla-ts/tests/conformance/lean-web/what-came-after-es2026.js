// What the standard got after ES2026 and engines have already (spec 010 FR10), from the draft of the next edition. V8 does not have the
// functions of iterators yet (docs/spec-issues/iterators-of-the-draft.md).
const parses = (text) => { try { new Function(text); return true; } catch { return false; } };
const has = (object, names) => names.map((name) => typeof object?.[name]).join();
log(parses('{ using x = null; }'), parses('async () => { await using x = null; }'));
log(has(Symbol, ['dispose', 'asyncDispose']));
log(has(globalThis, ['DisposableStack', 'AsyncDisposableStack', 'SuppressedError']));
log(has(Iterator.prototype, [Symbol.dispose ?? '']), has(Atomics, ['pause']));
log(has(Iterator, ['zip', 'zipKeyed']), has(Iterator.prototype, ['chunks', 'windows', 'includes', 'join']));
/* v8:
true true
"symbol,symbol"
"function,function,function"
"function" "function"
"undefined,undefined" "undefined,undefined,undefined,undefined"
spidermonkey, javascriptcore, test262:
true true
"symbol,symbol"
"function,function,function"
"function" "function"
"function,function" "function,function,function,function"
*/
