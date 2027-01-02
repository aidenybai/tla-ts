import { brotliCompressSync, constants, deflateSync, gzipSync, zstdCompressSync } from "node:zlib";
import { expect, it } from "vite-plus/test";
import { getSequence, print } from "./web-harness";

// https://fetch.spec.whatwg.org/#handle-content-codings
it("removes a response's content codings from the last one applied", async () => {
  const text = Buffer.from("a page, a page, a page");
  const twice = getSequence(Buffer.concat([text, text]));
  const checked = zstdCompressSync(text, { params: { [constants.ZSTD_c_checksumFlag]: 1 } });
  const cases: readonly (readonly [string, Buffer, string])[] = [
    ['<<N("gzip")>>', Buffer.concat([gzipSync(text), gzipSync(text)]), twice],
    ['<<N("deflate"), N("br")>>', brotliCompressSync(deflateSync(text)), getSequence(text)],
    ['<<N("gzip")>>', deflateSync(text), "Absent"],
    ['<<N("zstd")>>', Buffer.concat([zstdCompressSync(text), checked]), twice],
    ['<<N("zstd")>>', checked.subarray(0, -1), "Absent"],
    ['<<N("zstd")>>', text, "Absent"],
  ];
  expect(
    await print(
      cases.map((entry) => `NetUncoded(${entry[0]}, ${getSequence(entry[1])}) = ${entry[2]}`),
      { isNative: true },
    ),
  ).toEqual(cases.map(() => "TRUE"));
});

// https://drafts.csswg.org/css-images-4/#image-set-notation
it("asks for the images that a style's value names", async () => {
  const cases: readonly (readonly [string, readonly string[]])[] = [
    ["url(one.png), linear-gradient(red, blue), url(two.png)", ["one.png", "two.png"]],
    ["image-set('one.png' 1x, 'two.png' 2x)", ["one.png"]],
    ["image-set('three.png' 3x, 'two.png' 192dpi)", ["two.png"]],
    ["image-set('low.png' .25x, 'half.png' .5x)", ["half.png"]],
    ["image-set('one.none' type('image/none'), 'two.png' 2x type('image/png'))", ["two.png"]],
    ["cross-fade(url(one.png), url(two.png))", ["one.png", "two.png"]],
    ["url(#paint)", []],
  ];
  expect(
    await print(
      cases.map(
        (entry) =>
          `[i \\in DOMAIN DrawnIn(CssTokensOf(N("${entry[0]}"))) |-> DrawnIn(CssTokensOf(N("${entry[0]}")))[i].url] = <<${entry[1].map((name) => `N("${name}")`).join(", ")}>>`,
      ),
      { isNative: true },
    ),
  ).toEqual(cases.map(() => "TRUE"));
});

it("takes the resolution of the image that a set gives", async () => {
  const cases: readonly (readonly [string, string])[] = [
    ["image-set('one.png' .5x)", "NumDivide(OneNum, NumFromInt(2))"],
    ["image-set('one.png' 192dpi)", "NumFromInt(2)"],
    ["image-set('one.png' calc(1x + 2x))", "NumFromInt(3)"],
    ["image-set('one.png' calc(-1 * 1x))", "PosZero"],
    ["image-set(linear-gradient(red, blue))", "OneNum"],
  ];
  const nothing = `DrawnChosen(CssTokensOf(N("image-set('one.none' type('image/none'))"))[1]) = Absent`;
  expect(
    await print(
      [
        ...cases.map(
          (entry) => `NumEqual(DrawnChosen(CssTokensOf(N("${entry[0]}"))[1]).density, ${entry[1]})`,
        ),
        nothing,
      ],
      { isNative: true },
    ),
  ).toEqual([...cases.map(() => "TRUE"), "TRUE"]);
});

it("copies the objects of a new page's realm as the module does", async () => {
  const objects = [
    '[proto |-> Obj(3), class |-> "builtin", slots |-> [id |-> "f", realm |-> 1], props |-> <<(N("a") :> [value |-> Obj(4), get |-> Absent, set |-> Absent])>>]',
    '[proto |-> Null, class |-> "platform", slots |-> [page |-> 1], props |-> <<(N("b") :> [value |-> Absent, get |-> Obj(5), set |-> Absent])>>]',
    '[proto |-> Obj(3), class |-> "ordinary", slots |-> [stackGet |-> Obj(6), stackSet |-> Obj(7)], props |-> <<(N("c") :> [value |-> Str(N("x")), get |-> Absent, set |-> Absent])>>]',
  ];
  const expressions = objects.map((object) => `WebMoveObject(${object}, 100, 2)`);
  expect(await print(expressions, { isNative: true })).toEqual(
    await print(expressions, { isNative: false }),
  );
});

// https://httpwg.org/http-extensions/draft-ietf-httpbis-rfc6265bis.html#name-the-samesite-attribute
it("tells whether two addresses are of one site", async () => {
  const cases: readonly (readonly [string, string, boolean])[] = [
    ["https://www.example.com/", "https://example.com:8443/a", true],
    ["https://www.example.com/", "wss://example.com/", true],
    ["http://example.com/", "https://example.com/", false],
    ["https://example.com/", "https://example.org/", false],
  ];
  expect(
    await print(
      cases.map(
        (entry) =>
          `NetIsNear(WebParseUrl(N("${entry[0]}"), Empty).url, WebParseUrl(N("${entry[1]}"), Empty).url)`,
      ),
      { isNative: true },
    ),
  ).toEqual(cases.map((entry) => String(entry[2]).toUpperCase()));
});

// https://html.spec.whatwg.org/multipage/semantics.html#shared-declarative-refresh-steps
it("reads the time and address of a refresh", async () => {
  const cases: readonly (readonly [string, string])[] = [
    ["", "Absent"],
    ["1", "[seconds |-> NumFromInt(1), url |-> Absent]"],
    ["1; url=foo", '[seconds |-> NumFromInt(1), url |-> N("foo")]'],
    ["1url=foo", "Absent"],
    ["1 x;url=foo", '[seconds |-> NumFromInt(1), url |-> N("x;url=foo")]'],
    ["  1  ,  URL  =  foo", '[seconds |-> NumFromInt(1), url |-> N("foo")]'],
    ["1; url='foo'bar", '[seconds |-> NumFromInt(1), url |-> N("foo")]'],
    ["1; url foo", '[seconds |-> NumFromInt(1), url |-> N("url foo")]'],
    ["1; ufoo", '[seconds |-> NumFromInt(1), url |-> N("ufoo")]'],
    [".9; foo", '[seconds |-> PosZero, url |-> N("foo")]'],
    ["; foo", "Absent"],
  ];
  expect(
    await print(
      cases.map((entry) => `RefreshRead(N("${entry[0]}")) = ${entry[1]}`),
      { isNative: true },
    ),
  ).toEqual(cases.map(() => "TRUE"));
});

// https://w3c.github.io/webappsec-fetch-metadata/#sec-fetch-site-header
it("tells a server the site of a navigation that a service worker passes on", async () => {
  const url = (text: string) => `WebParseUrl(N("${text}"), Empty).url`;
  const request = (more: string) =>
    `[urls |-> <<${url("https://example.com/")}>>, origin |-> ${url("https://example.com/")}, destination |-> <<>>, mode |-> N("navigate")]${more}`;
  const past = `[past |-> [urls |-> <<${url("https://example.org/")}>>, destination |-> N("iframe")]]`;
  expect(
    await print(
      [request(""), request(` @@ ${past}`)].map(
        (query, index) =>
          `NetMetadata(${query})[3][2] = N("${["same-origin", "cross-site"][index]}")`,
      ),
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE"]);
});
