import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const CONTEXT = "[item |-> <<0, 0>>, pos |-> 1, size |-> 1]";

// https://www.w3.org/TR/1999/REC-xpath-19991116/#corelib
it("gives the results that the XPath standard shows", async () => {
  const cases = {
    "substring('12345', 1.5, 2.6)": "234",
    "substring('12345', 0, 3)": "12",
    "substring('12345', 0 div 0, 3)": "",
    "substring('12345', 1, 0 div 0)": "",
    "substring('12345', -42, 1 div 0)": "12345",
    "substring('12345', -1 div 0, 1 div 0)": "",
    "substring-before('1999/04/01', '/')": "1999",
    "substring-after('1999/04/01', '/')": "04/01",
    "substring-after('1999/04/01', '19')": "99/04/01",
    "translate('bar', 'abc', 'ABC')": "BAr",
    "translate('--aaa--', 'abc-', 'ABC')": "AAA",
    "3 > 2 > 1": "false",
    "5 mod -2": "1",
    "-5 mod 2": "-1",
    "1 div -0": "-Infinity",
    "string(1 div 3000000000)": "0.0000000003333333333333333",
  };
  expect(
    await print(
      Object.entries(cases).map(
        (entry) =>
          `LET parsed == XpBinary(XpTokens(N(${JSON.stringify(entry[0])}), 1, <<>>), 1, 1) IN XpStr(0, XpEval(0, ${CONTEXT}, parsed.e)) = N(${JSON.stringify(entry[1])})`,
      ),
      { isNative: true },
    ),
  ).toEqual(Object.keys(cases).map(() => "TRUE"));
});

it("refuses what isn't legal", async () => {
  const texts = [
    "1 +",
    "a b",
    "count('a')",
    "last(1)",
    "$name",
    "child::",
    ".[1]",
    "a:b:c",
    "'open",
  ];
  expect(
    await print(
      texts.map(
        (text) =>
          `LET tokens == XpTokens(N(${JSON.stringify(text)}), 1, <<>>)
               parsed == IF tokens = Absent THEN XpNone ELSE XpBinary(tokens, 1, 1)
           IN IF parsed.e = Absent THEN FALSE ELSE parsed.i > Len(tokens) /\\ XpType(parsed.e) # "bad"`,
      ),
      { isNative: true },
    ),
  ).toEqual(texts.map(() => "FALSE"));
});
