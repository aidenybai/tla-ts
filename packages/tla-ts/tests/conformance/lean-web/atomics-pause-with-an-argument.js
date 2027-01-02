// not yet: v8, spidermonkey, javascriptcore
// `Atomics.pause` has no parameter in the standard, so it takes any argument. The engines do what the proposal said before: an argument has to be an integral Number.
for (const x of ['1', 1.5, NaN, Infinity, null, 1n]) {
  try { log(String(Atomics.pause(x))); } catch (error) { log(error.name); }
}
log(String(Atomics.pause()), String(Atomics.pause(3)), String(Atomics.pause(-1)), Atomics.pause.length);
/* v8, spidermonkey, javascriptcore:
"TypeError"
"TypeError"
"TypeError"
"TypeError"
"TypeError"
"TypeError"
"undefined" "undefined" "undefined" 0
test262:
"undefined"
"undefined"
"undefined"
"undefined"
"undefined"
"undefined"
"undefined" "undefined" "undefined" 0
*/
