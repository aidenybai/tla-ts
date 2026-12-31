// not yet: javascriptcore
// The initializer of a field is in a function of its own that is not async (await-in-a-field.js), so in a script `await`
// is a name there, whatever is around the class. JavaScriptCore refuses it in a static block and in the parameters of an
// async function, but for the functions in the initializer, and some places of that name in any async function.
const read = (text) => { try { new Function(text); return 'accepted'; } catch (error) { return error.name; } };
const around = ['const c = %;', 'function* g(a = %) {}', 'async function f() { return %; }',
  'class O { static { const c = %; } }', 'async function f(a = %) {}', '(async (a = %) => a);', '({ async m(a = %) {} });'];
const fields = ['x = await', 'x = await.a', 'x = { await }', 'x = (await) => 1', 'x = class await {}',
  'x = () => await', 'x = { m(a = await) {} }', 'x = function await() {}', 'x = { await: 1 }'];
for (const outer of around)
  log(outer, fields.filter((field) => read(outer.replace('%', `class { ${field}; }`)) !== 'accepted').join(' | '));
/* v8, spidermonkey, test262:
"const c = %;" ""
"function* g(a = %) {}" ""
"async function f() { return %; }" ""
"class O { static { const c = %; } }" ""
"async function f(a = %) {}" ""
"(async (a = %) => a);" ""
"({ async m(a = %) {} });" ""
javascriptcore:
"const c = %;" ""
"function* g(a = %) {}" ""
"async function f() { return %; }" "x = { await } | x = (await) => 1 | x = class await {}"
"class O { static { const c = %; } }" "x = await | x = await.a | x = { await } | x = (await) => 1 | x = class await {}"
"async function f(a = %) {}" "x = await | x = await.a | x = { await } | x = (await) => 1 | x = class await {}"
"(async (a = %) => a);" "x = await | x = await.a | x = { await } | x = (await) => 1 | x = class await {}"
"({ async m(a = %) {} });" "x = await | x = await.a | x = { await } | x = (await) => 1 | x = class await {}"
*/
