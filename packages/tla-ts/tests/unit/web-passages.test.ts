import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getBoolean = (isTrue: boolean) => String(isTrue).toUpperCase();

// https://wicg.github.io/scroll-to-text-fragment/#parse-a-text-directive
it("reads the text directives of a fragment", async () => {
  const getTerm = (term: string | undefined) => (term === undefined ? "Absent" : `N("${term}")`);
  const getDirective = (terms: Partial<Record<"prefix" | "start" | "end" | "suffix", string>>) =>
    `<<[prefix |-> ${getTerm(terms.prefix)}, start |-> ${getTerm(terms.start)}, end |-> ${getTerm(terms.end)}, suffix |-> ${getTerm(terms.suffix)}]>>`;
  const cases: readonly (readonly [string, string])[] = [
    ["text=One", getDirective({ start: "one" })],
    ["text=one,two", getDirective({ start: "one", end: "two" })],
    ["text=a-,one,two,-b", getDirective({ prefix: "a", start: "one", end: "two", suffix: "b" })],
    ["other&text=one%20%2C%2D", getDirective({ start: "one ,-" })],
    ["text=", "<<>>"],
    ["text=a-", "<<>>"],
    ["text=-a", "<<>>"],
    ["text=a-b", "<<>>"],
    ["text=one,two,three", "<<>>"],
    ["text=a-,one,two,-b,c", "<<>>"],
    ["TEXT=one", "<<>>"],
  ];
  expect(
    await print(
      cases.map((entry) => `PassageParsed(N("${entry[0]}")) = ${entry[1]}`),
      { isNative: true },
    ),
  ).toEqual(cases.map(() => "TRUE"));
});

// https://wicg.github.io/scroll-to-text-fragment/#find-a-range-from-a-text-directive
it("finds a text directive's range between word boundaries", async () => {
  const text = "The quick  brown fox. The quick red fox isn't 3.5 miles off";
  const cases: readonly (readonly [string, string | undefined])[] = [
    ["quick brown", "quick brown"],
    ["THE", "the"],
    ["uick", undefined],
    ["quic", undefined],
    ["quic,-k", "quic"],
    ["qui-,ck", "ck"],
    ["quick-,red", "red"],
    ["quick,-red", "quick"],
    ["the,fox,-isn", undefined],
    ["the,fox,-isn't", "the quick brown fox. the quick red fox"],
    ["the-,quick,fox", "quick brown fox"],
    ["isn", undefined],
    ["3", undefined],
    ["3.5", "3.5"],
    ["red,brown", undefined],
    ["caf%C3%A9", undefined],
  ];
  expect(
    await print(
      cases.map(
        (entry) =>
          `LET text == PassageRead(PassageNoText, Null, N("${text}"), FALSE).text at == PassageSeek(text, PassageParsed(N("text=${entry[0]}"))[1], 1) IN IF at = Absent THEN ${getBoolean(entry[1] === undefined)} ELSE SubSeq(text, at[1], at[2] - 1) = N("${entry[1] ?? ""}")`,
      ),
      { isNative: true },
    ),
  ).toEqual(cases.map(() => "TRUE"));
});

it("compares text without case and accents and keeps blocks apart", async () => {
  const getText = (units: string) => `PassageRead(PassageNoText, Null, ${units}, FALSE)`;
  expect(
    await print(
      [
        `${getText("<<67, 97, 102, 233>>")}.text = N("cafe")`,
        `${getText("<<97, 160, 10, 32, 98>>")}.text = N("a  b")`,
        `PassageSeek(PassageRead(PassageBreak(${getText('N("one ")')}), Null, N("two"), FALSE).text, PassageParsed(N("text=one%20two"))[1], 1) = Absent`,
        `PassageSeek(PassageRead(PassageBreak(${getText('N("one ")')}), Null, N("two"), FALSE).text, PassageParsed(N("text=one-,two"))[1], 1) = <<6, 9>>`,
        `PassageCut(WebParseUrl(N("https://one.example/#here:~:text=a"), Empty).url).directive = N("text=a")`,
        `PassageCut(WebParseUrl(N("https://one.example/#here:~:text=a"), Empty).url).url.fragment = N("here")`,
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE", "TRUE", "TRUE", "TRUE", "TRUE"]);
});
