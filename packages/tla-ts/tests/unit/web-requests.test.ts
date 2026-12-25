import { brotliCompressSync, deflateSync, gzipSync } from "node:zlib";
import { expect, it } from "vite-plus/test";
import { getSequence, print } from "./web-harness";

// https://fetch.spec.whatwg.org/#handle-content-codings
it("removes a response's content codings from the last one applied", async () => {
  const text = Buffer.from("a page, a page, a page");
  const twice = getSequence(Buffer.concat([text, text]));
  const cases: readonly (readonly [string, Buffer, string])[] = [
    ['<<N("gzip")>>', Buffer.concat([gzipSync(text), gzipSync(text)]), twice],
    ['<<N("deflate"), N("br")>>', brotliCompressSync(deflateSync(text)), getSequence(text)],
    ['<<N("gzip")>>', deflateSync(text), "Absent"],
  ];
  expect(
    await print(
      cases.map((entry) => `NetUncoded(${entry[0]}, ${getSequence(entry[1])}) = ${entry[2]}`),
      true,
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
      true,
    ),
  ).toEqual(cases.map(() => "TRUE"));
});
