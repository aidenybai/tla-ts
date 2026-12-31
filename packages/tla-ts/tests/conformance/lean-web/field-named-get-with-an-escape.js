// mode: strict
// parse
// not yet: v8
// A field can have the name `get` or `set`, also written with an escape, and a line break can end it (§15.7, §12.10.1).
// V8 takes the escaped word before a name for the start of an accessor, where an escape is not allowed.
// also: class a{\u0067et⏎a}
// also: class a{s\u0065t⏎a}
// also: class a{\u0067et⏎0}
// also: class a{\u0067et⏎''}
// also: class a{\u0067et⏎[a]}
// also: class a{\u0067et⏎#a}
// also: class a{\u0067et⏎a(){}}
// also: class a{static \u0067et⏎a}
class A {
  \u0067et
  a
}
/* v8:
is no program
spidermonkey, javascriptcore, test262:
is a program
*/
