// mode: strict
// parse
// not yet: javascriptcore
// `await` starts a unary expression, which cannot follow `new` (§13.3, §15.8), nor `extends` (§15.7). JavaScriptCore takes it.
// also: async function a(){new await a}
// also: async a=>new await a
// also in a module: new await a
// also: async function a(){class b extends await c{}}
// also: async()=>class extends await a{}
// also in a module: class a extends await b{}
// also in a module: export default class extends await a{}
async () => { new await f(); };
/* v8, spidermonkey, test262:
is no program
javascriptcore:
is a program
*/
