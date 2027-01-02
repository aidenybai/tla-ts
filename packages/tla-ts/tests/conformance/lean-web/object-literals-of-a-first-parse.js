// parse
// Two early error rules are not applied to an object literal that becomes a pattern: that it has `a = 1` in it, and that it has `__proto__: a` twice
// (§13.2.5.1). It does so on the left of `=`, and in the head of an arrow function, async or not.
// also: ({a=1})=>b
// also: async({a=1})=>b
// also: ({__proto__:a,__proto__:b}=c)
// also: ({__proto__:a,__proto__:b})=>c
// also: async({__proto__:a,__proto__:b})=>c
// also: for({a=1}of b);
// also: [{a=1}]=b
// also: (a={b=1}=c)=>d
({ a = 1 } = b);
/* all:
is a program
*/
