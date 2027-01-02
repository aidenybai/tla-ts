// mode: strict
// parse
// not yet: v8
// `new` cannot stand before `import(…)` (§13.3), whatever follows. V8 takes it when a property or a template follows.
// also: new import(a).a
// also: new import(a)[a]
// also: new import(a)``
() => new import('').a;
/* v8:
is a program
spidermonkey, javascriptcore, test262:
is no program
*/
