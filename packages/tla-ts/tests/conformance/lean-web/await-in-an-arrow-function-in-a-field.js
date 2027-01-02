// parse
// not yet: javascriptcore
// The same as `await-as-a-name-in-a-field.js`, for a text that is only parsed: in a script `await` is a name in the initializer of a field, also
// inside of an async function (§15.7, corrected).
// also: async function a(){(class{a=await=>a})}
// also in strict code: async function a(){class a{a=await=>a}}
async function f() { class A { a = await => a; } }
/* v8, spidermonkey, test262:
is a program
javascriptcore:
is no program
*/
