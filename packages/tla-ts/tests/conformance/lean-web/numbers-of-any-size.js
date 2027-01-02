// A decimal number can have any exponent (§7.1.4.1.2): a run must not write out what nobody reads. The largest and the smallest
// Number, and the places where a number rounds beyond them, with exponents that are far from what the digits say.
const texts = [
  '1e40000', '-350.88e+220707', '1e1000000000', '-1e+99999999999999999999', '1e-1000000000', '-1e-99999999999999999999',
  '0e1000000000', '-0.0e-99999999999', '0.0000001e-99999999999', '1.7976931348623158e308', '1.7976931348623159e308',
  '1e-324', '2.4703282292062327e-324', '2.4703282292062328e-324', '123456789012345678901234567890e-1100',
];
for (const text of texts) log(text, Number(text), parseFloat(text + 'x'), (0, eval)(text));
const zeros = '0'.repeat(2000);
log(Number('17976931348623157' + zeros + 'e-1708'), Number('1' + zeros + 'e-1691'), Number('1' + zeros + 'e-1692'));
log(Number('0.' + zeros + '5e-323'), Number('0.' + zeros + '5e1677'), Number('0.' + zeros + '1234567890123456789012345e2001'));
log(JSON.parse('[1e1000000000, -1e-1000000000, 1.5e+99999]'), '1e1000000000' == Infinity, isNaN('1e1000000000'));
/* all:
"1e40000" Infinity Infinity Infinity
"-350.88e+220707" -Infinity -Infinity -Infinity
"1e1000000000" Infinity Infinity Infinity
"-1e+99999999999999999999" -Infinity -Infinity -Infinity
"1e-1000000000" 0 0 0
"-1e-99999999999999999999" -0 -0 -0
"0e1000000000" 0 0 0
"-0.0e-99999999999" -0 -0 -0
"0.0000001e-99999999999" 0 0 0
"1.7976931348623158e308" 1.7976931348623157e+308 1.7976931348623157e+308 1.7976931348623157e+308
"1.7976931348623159e308" Infinity Infinity Infinity
"1e-324" 0 0 0
"2.4703282292062327e-324" 0 0 0
"2.4703282292062328e-324" 5e-324 5e-324 5e-324
"123456789012345678901234567890e-1100" 0 0 0
1.7976931348623157e+308 Infinity 1e+308
0 5e-324 1.2345678901234567
array{ 0: Infinity 1: -0 2: Infinity length-e-c: 3 } true false
*/
