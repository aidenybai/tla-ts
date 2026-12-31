// A line terminator can make a text acceptable that is not without it, against a sentence of §5.1.5.8 (docs/spec-issues/grammar-conventions.md).
const parses = (text) => { try { Function(text); return true; } catch { return false; } };
log(parses("a b"), parses("a\nb"), parses("{ 1 2 } 3"), parses("{ 1\n2 } 3"));
log(parses("a + b"), parses("a\n+\nb"), parses("return a"), parses("return\na"));
log(parses("throw a"), parses("throw\na"));
/* all:
false true false true
true true true true
true false
*/
