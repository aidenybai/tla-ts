// parse
// What can be the head of an arrow function is parsed twice, and the early error rules apply to both (§5.1.4). In a generator the first parse of the
// head of an async arrow function has [Yield], and `yield` is no name in it, not even with an escape (§13.1.1). The second one has only [Await].
// also: async function*a(){async(yi\u0065ld)=>1}
// also: function*a(){async(b=yi\u0065ld)=>1}
// also: function*a(){async([b=yi\u0065ld])=>1}
// also: function*a(){async({b=yi\u0065ld})=>1}
// also: function*a(){async({[yi\u0065ld]:b})=>1}
// also: function*a(){async(b=yi\u0065ld=>1)=>1}
// also: function*a(){async(b=yield=>1)=>1}
// also: function*a(){async(b=async yield=>1)=>1}
function* g() { async (yi\u0065ld) => 1; }
/* all:
is no program
*/
