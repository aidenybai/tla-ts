// mode: strict
// parse
// not yet: v8
// In strict code a call is no target for an assignment (§13.15.1, §8.6.4). V8 takes one there wherever sloppy code
// can have it, and the program throws a ReferenceError if it gets that far.
// also: a()=a
// also: (a())=a
// also: async(a)=a
// also: a()+=a
// also: a()++
// also: ++a()
// also: for(a()in a)a
// also: for(a()of a)a
// also: ``()=a
// also: ``()++
f() = 1;
/* v8:
is a program
spidermonkey, javascriptcore, test262:
is no program
*/
