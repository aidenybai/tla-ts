// mode: module
// parse
// not yet: v8
// The comments of HTML are only for scripts (§B.1.1). In a module `a<!--b` is `a < !(--b)`, and V8 refuses it.
// also: a=1<!--b
// also: a<!--b.c
// also: a⏎<!--b
// also: a<!--a
a<!--b;
/* v8:
is no program
spidermonkey, javascriptcore, test262:
is a program
*/
