// mode: strict
// parse
// not yet: v8, spidermonkey
// The initializer of a field and a static block cannot refer to `arguments` (§15.7.1). A label with that name refers to
// nothing, and test262 has one in both. V8 and SpiderMonkey refuse it.
// also: class a{static{arguments:a}}
// also: class a{a=a=>{arguments:a}}
class A {
  static {
    arguments: while (true) break arguments;
  }
}
/* v8, spidermonkey:
is no program
javascriptcore, test262:
is a program
*/
