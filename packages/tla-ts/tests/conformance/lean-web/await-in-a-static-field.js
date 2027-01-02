// mode: strict
// parse
// not yet: v8
// In a script `await` is a name, except in an async function and in a static block (§13.1, §15.7.1). V8 refuses it in the
// initializer of a static field as well.
// also: class a{static a=await}
// also: class a{static[a]=await}
class A {
  static a = await;
}
/* v8:
is no program
spidermonkey, javascriptcore, test262:
is a program
*/
