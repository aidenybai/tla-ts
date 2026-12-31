// Any number of zeros can be in front of the digits of `\u{…}` (§12.9.4, §12.9.6, §22.2.1). Here the lexer asks for their value where they end.
// Asked after each of them it takes the square of their number: a pattern with 8,192 zeros took 22 s, and has 20,000 here (spec 015 FR17).
var zeros = "0".repeat(20000);
function outcome(f) {
  try {
    return String(f());
  } catch (e) {
    return e.name;
  }
}
for (var digits of ["41", "10FFFF", "110000"]) {
  var escape = "\\u{" + zeros + digits + "}";
  print(digits + ": " + [
    outcome(() => eval("'" + escape + "'").codePointAt(0)),
    outcome(() => eval("(strings => strings[0] === undefined)`" + escape + "`")),
    outcome(() => new RegExp("^" + escape + "$", "u").test(String.fromCodePoint(parseInt(digits, 16) % 0x110000))),
  ].join(", "));
}
/* all:
41: 65, false, true
10FFFF: 1114111, false, true
110000: SyntaxError, true, SyntaxError
*/
