import { inflateSync } from "node:zlib";
import { expect, it } from "vite-plus/test";
import { decodePicture } from "../../scripts/wpt-pictures";
import { getSequence, print } from "./web-harness";

const getNumbers = (text: string) => (text.match(/\d+/g) ?? []).map(Number);

const PIXELS = [255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 1, 2, 3, 4];
const PICTURE = (space: string) =>
  `[width |-> 2, height |-> 2, space |-> N("${space}"), bits |-> 8, octets |-> ${getSequence(Uint8Array.from(PIXELS))}]`;

it("writes PNG files that zlib and the decoder read", async () => {
  const [file, read, space] = await print(
    [
      `PngEncode(${PICTURE("srgb")})`,
      `FoldLeftSeq(PngDecode(PngEncode(${PICTURE("srgb")})).block.pages)`,
      `PngDecode(PngEncode(${PICTURE("display-p3")})).space = N("display-p3")`,
    ],
    true,
  );
  const bytes = Buffer.from(getNumbers(file));
  const start = bytes.indexOf("IDAT") + 4;
  const rows = inflateSync(bytes.subarray(start, start + bytes.readUInt32BE(start - 8)));
  expect([...rows]).toEqual([0, ...PIXELS.slice(0, 8), 0, ...PIXELS.slice(8)]);
  expect(getNumbers(read)).toEqual(PIXELS);
  expect(space).toBe("TRUE");
});

const JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wAARCAAFAAYDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAb/xAAdEAABAgcAAAAAAAAAAAAAAAAAAgMEBQYHEUFS/8QAFQEBAQAAAAAAAAAAAAAAAAAABAf/xAAcEQABBAMBAAAAAAAAAAAAAAABAAMFBgIEMVH/2gAMAwEAAhEDEQA/AKyl7eShqGwlOuQAT+z2qYZlHsG9nIAH1KrEptmLZJcPF//Z",
  "base64",
);
const JPEG_COLORS =
  "0008ff180dfd4e10ef8312deb813d1d518cc0b35ff2a3bfd5f3dec933ed9c73fc7e444c21475ea3279e3667bca987bb3ca7b9be87e941caedd3ab3d26eb4b69fb398cfb17bebb56f22dfd93fe3cb72e3aba1e286d2e164ece455";

const PROGRESSIVE_JPEG = Buffer.from(
  "/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAYEBQYFBAYGBQYHBwYIChAKCgkJChQODwwQFxQYGBcUFhYaHSUfGhsjHBYWICwgIyYnKSopGR8tMC0oMCUoKSj/2wBDAQcHBwoIChMKChMoGhYaKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCgoKCj/wgARCAAFAAYDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAVAQEBAAAAAAAAAAAAAAAAAAADBv/aAAwDAQACEAMQAAABrCfX/8QAGBAAAgMAAAAAAAAAAAAAAAAAAQIDBAX/2gAIAQEAAQUCq58QX//EABoRAAAHAAAAAAAAAAAAAAAAAAACAwQFFCL/2gAIAQMBAT8BjHStUmh//8QAGREAAgMBAAAAAAAAAAAAAAAAAQIABAUD/9oACAECAQE/AdPVuJacL0M//8QAFBABAAAAAAAAAAAAAAAAAAAAAP/aAAgBAQAGPwJ//8QAFxAAAwEAAAAAAAAAAAAAAAAAAAEhof/aAAgBAQABPyGMWH//2gAMAwEAAgADAAAAEAP/xAAWEQEBAQAAAAAAAAAAAAAAAAABADH/2gAIAQMBAT8Qaisv/8QAFhEBAQEAAAAAAAAAAAAAAAAAAQBR/9oACAECAQE/ECCgdv/EABYQAAMAAAAAAAAAAAAAAAAAAAARQf/aAAgBAQABPxBPgP/Z",
  "base64",
);

it("decodes baseline and progressive JPEGs as libjpeg's djpeg does", async () => {
  const printed = await print(
    [JPEG, PROGRESSIVE_JPEG].map(
      (file) => `FoldLeftSeq(PictureDecode(${getSequence(file)}).block.pages)`,
    ),
    true,
  );
  const octets = [
    ...printed.map(getNumbers),
    ...[JPEG, PROGRESSIVE_JPEG].map((file) => [...(decodePicture(file)?.octets ?? [])]),
  ];
  const colors = octets.map((all) =>
    Buffer.from(all.filter((_value, index) => index % 4 !== 3)).toString("hex"),
  );
  expect(colors).toEqual([JPEG_COLORS, JPEG_COLORS, JPEG_COLORS, JPEG_COLORS]);
});

// https://www.w3.org/TR/compositing-1/#porterduffcompositingoperators
it("mixes half of a red with an opaque blue", async () => {
  const cases = [
    ["source-over", [128, 0, 128, 255]],
    ["source-in", [255, 0, 0, 128]],
    ["source-out", [0, 0, 0, 0]],
    ["source-atop", [128, 0, 128, 255]],
    ["destination-over", [0, 0, 255, 255]],
    ["destination-in", [0, 0, 255, 128]],
    ["destination-out", [0, 0, 255, 128]],
    ["xor", [0, 0, 255, 128]],
    ["copy", [255, 0, 0, 128]],
    ["clear", [0, 0, 0, 0]],
  ] as const;
  const printed = await print(
    cases.map(
      (entry) =>
        `CanvasOctets(CanvasMixed(N("${entry[0]}"), <<PathHalf, PosZero, PosZero, PathHalf>>, <<PosZero, PosZero, OneNum, OneNum>>))`,
    ),
    true,
  );
  expect(printed.map(getNumbers)).toEqual(cases.map((entry) => entry[1]));
});

it("covers the pixels that a shape's edges cross in part", async () => {
  const getPoint = (left: number, top: number) => `<<NumFromInt(${left}), NumFromInt(${top})>>`;
  const [cover] = await print(
    [
      `CanvasCover(CanvasShape(<<<<${getPoint(0, 0)}, ${getPoint(4, 0)}, ${getPoint(0, 2)}>>>>, FALSE), <<0, 0, 4, 2>>)`,
    ],
    true,
  );
  expect(getNumbers(cover)).toEqual([256, 256, 192, 64, 192, 64, 0, 0]);
});

// https://html.spec.whatwg.org/multipage/canvas.html#dom-context-2d-fillstyle
it("has no color for a text whose units need an element", async () => {
  const getColor = (text: string) =>
    `CssGivenColor(N("${text}"), (CssChannelKey(N("scheme")) :> 1) @@ CssAbsolute)`;
  expect(
    await print(
      [
        `${getColor("light-dark(rgb(calc(255 * 1em / 1px) 0 0), blue)")} = Absent`,
        `${getColor("light-dark(rgb(calc(255 * 2px / 1px) 0 0), blue)")} = Absent`,
        'CanvasExtent(StrToNum(N("2147483647")))',
        'CanvasExtent(StrToNum(N("9007199254740991")))',
      ],
      true,
    ),
  ).toEqual(["TRUE", "FALSE", "2147483647", "2147483647"]);
});
