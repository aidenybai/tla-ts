// An engine that sets the digits of a BigInt aside before it computes, 64 bits each, has no room for some sums, products and powers that
// would fit (spec 011 FR8). `++`, `--`, `~` and `%` have ways of their own. B is the largest number of bits: 2 ** 30 in V8, 2 ** 20 in the others.
let B = 2 ** 20;
try { 1n << BigInt(B); B = 2 ** 30; } catch { }
const say = (name, f) => { let kind; try { kind = typeof f(); } catch (e) { kind = e.name; } log(name, kind); };
const bits = (n) => 1n << BigInt(n - 1), a = bits(B), less = bits(B - 65);
say('a + 1n', () => a + 1n);
say('with a digit less', () => less + 1n);
say('a + 0n', () => a + 0n);
say('a + -1n', () => a + -1n);
say('-a - 1n', () => -a - 1n);
say('a - -1n', () => a - -1n);
say('a - 1n', () => a - 1n);
say('++', () => { let x = a; return ++x; });
say('+= 1n', () => { let x = a; return x += 1n; });
say('~', () => ~a);
say('a * 1n', () => a * 1n);
say('less * 1n', () => less * 1n);
say('a % 3n', () => a % 3n);
say('2n ** last', () => 2n ** BigInt(B - 1));
// In V8 the square on the way to this power takes many seconds.
if (B === 2 ** 20) say('(2n ** third) ** 3n', () => bits((B + 2) / 3) ** 3n);
say('-a ** 1n', () => (-a) ** 1n);
/* v8, test262:
"a + 1n" "RangeError"
"with a digit less" "bigint"
"a + 0n" "bigint"
"a + -1n" "bigint"
"-a - 1n" "RangeError"
"a - -1n" "RangeError"
"a - 1n" "bigint"
"++" "bigint"
"+= 1n" "RangeError"
"~" "bigint"
"a * 1n" "RangeError"
"less * 1n" "bigint"
"a % 3n" "bigint"
"2n ** last" "bigint"
"-a ** 1n" "bigint"
spidermonkey:
"a + 1n" "RangeError"
"with a digit less" "bigint"
"a + 0n" "bigint"
"a + -1n" "bigint"
"-a - 1n" "RangeError"
"a - -1n" "RangeError"
"a - 1n" "bigint"
"++" "bigint"
"+= 1n" "RangeError"
"~" "bigint"
"a * 1n" "RangeError"
"less * 1n" "bigint"
"a % 3n" "bigint"
"2n ** last" "bigint"
"(2n ** third) ** 3n" "RangeError"
"-a ** 1n" "bigint"
javascriptcore:
"a + 1n" "bigint"
"with a digit less" "bigint"
"a + 0n" "bigint"
"a + -1n" "bigint"
"-a - 1n" "bigint"
"a - -1n" "bigint"
"a - 1n" "bigint"
"++" "bigint"
"+= 1n" "bigint"
"~" "bigint"
"a * 1n" "bigint"
"less * 1n" "bigint"
"a % 3n" "bigint"
"2n ** last" "bigint"
"(2n ** third) ** 3n" "bigint"
"-a ** 1n" "bigint"
*/
