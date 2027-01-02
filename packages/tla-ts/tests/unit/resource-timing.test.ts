import { expect, it } from "vite-plus/test";
import { getSequence, print } from "./web-harness";

const getUrl = (text: string) => `WebParseUrl(N("${text}"), Empty).url`;

// https://mimesniff.spec.whatwg.org/#minimize-a-supported-mime-type
it("shows a page the least of a resource's type", async () => {
  const cases: readonly (readonly [string, string])[] = [
    ["application/x-javascript", "text/javascript"],
    ["text/json;charset=utf-8", "application/json"],
    ["application/ld+json", "application/json"],
    ["image/svg+xml", "image/svg+xml"],
    ["application/rss+xml", "application/xml"],
    ["TEXT/HTML; charset=utf-8", "text/html"],
    ["image/png;a", "image/png"],
    ["image/jpe", ""],
    ["application/abcd", ""],
  ];
  expect(
    await print(
      cases.map((entry) => `NetMinimal(MimeParse(N("${entry[0]}"))) = N("${entry[1]}")`),
      { isNative: true },
    ),
  ).toEqual(cases.map(() => "TRUE"));
});

// https://fetch.spec.whatwg.org/#concept-request-tainted-origin
it("tells whether redirects left an origin that the request isn't from", async () => {
  const here = "https://example.com/";
  const there = "https://example.org/";
  const cases: readonly (readonly [readonly string[], boolean])[] = [
    [[there], false],
    [[here, there], false],
    [[there, `${there}a`], false],
    [[there, here], true],
    [[here, there, here], true],
  ];
  expect(
    await print(
      cases.map((entry) => `NetIsAstray(<<${entry[0].map(getUrl).join(", ")}>>, ${getUrl(here)})`),
      { isNative: true },
    ),
  ).toEqual(cases.map((entry) => String(entry[1]).toUpperCase()));
});

// https://www.rfc-editor.org/rfc/rfc9112#section-6.3
it("ends a body where its Content-Length says", async () => {
  const cases: readonly (readonly [string, string])[] = [
    ["3", "abc"],
    ["6", "abcdef"],
    ["9", "abcdef"],
    ["x", "abcdef"],
  ];
  expect(
    await print(
      cases.map(
        (entry) =>
          `NetCut([method |-> N("GET")], [status |-> 200, list |-> <<<<N("Content-Length"), N("${entry[0]}")>>>>, bytes |-> N("abcdef"), rest |-> Absent]).bytes = N("${entry[1]}")`,
      ),
      { isNative: true },
    ),
  ).toEqual(cases.map(() => "TRUE"));
});

// https://learn.microsoft.com/en-us/windows/win32/gdi/bitmap-storage
it("reads the pixels of a bitmap file", async () => {
  const getFile = (bits: number, height: number, colors: readonly number[], rows: Buffer) => {
    const head = Buffer.alloc(54);
    head.write("BM", "latin1");
    head.writeUInt32LE(54 + colors.length, 10);
    head.writeUInt32LE(40, 14);
    head.writeInt32LE(2, 18);
    head.writeInt32LE(height, 22);
    head.writeUInt16LE(1, 26);
    head.writeUInt16LE(bits, 28);
    return getSequence(Buffer.concat([head, Buffer.from(colors), rows]));
  };
  const pixels = [255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255];
  const colors = [0, 0, 255, 0, 0, 255, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0];
  const files = [
    getFile(24, 2, [], Buffer.from([255, 0, 0, 255, 255, 255, 0, 0, 0, 0, 255, 0, 255, 0, 0, 0])),
    getFile(24, -2, [], Buffer.from([0, 0, 255, 0, 255, 0, 0, 0, 255, 0, 0, 255, 255, 255, 0, 0])),
    getFile(4, 2, colors, Buffer.from([0x23, 0, 0, 0, 0x01, 0, 0, 0])),
    getFile(16, 2, [], Buffer.from([0x1f, 0, 0xff, 0x7f, 0, 0x7c, 0xe0, 0x03])),
  ];
  const picture = `PictureOf(2, 2, ${getSequence(Buffer.from(pixels))})`;
  expect(
    await print(
      files.map((file) => `BmpDecode(${file}) = ${picture}`),
      { isNative: true },
    ),
  ).toEqual(files.map(() => "TRUE"));
});
