// mode: strict
// parse
// not yet: javascriptcore
// Any word can be the name of a property, and of what a module exports, also with an escape (§13.2.5, §15.7, §16.2.2, §16.2.3). JavaScriptCore
// refuses a reserved word with an escape in an `import` and an `export`, and after `get` and `set` in a class. For any other property it takes it.
// also: class A{set \u0069f(a){}}
// also: class A{static get \u0069f(){}}
// also: class A{get l\u0065t(){}}
// also: class A{get aw\u0061it(){}}
// also: class A{get yi\u0065ld(){}}
// also: class A{get st\u0061tic(){}}
// also in sloppy code: (class{get \u0069f(){}})
// also in a module: export*as \u0069f from''
// also in a module: export*as aw\u0061it from''
// also in a module: export*as l\u0065t from''
// also in a module: export*as yi\u0065ld from''
// also in a module: export{\u0069f}from''
// also in a module: export{st\u0061tic}from''
// also in a module: export{a as \u0069f}from''
// also in a module: import{\u0069f as a}from''
// also in a module: import{aw\u0061it as a}from''
// also in a module: import{yi\u0065ld as a}from''
// also: class a{set l\u0065t(a){}}
// also: class a{set aw\u0061it(a){}}
// also: class a{set yi\u0065ld(a){}}
class A { get \u0069f() {} }
/* v8, spidermonkey, test262:
is a program
javascriptcore:
is no program
*/
