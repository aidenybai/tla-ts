import { createHash } from "node:crypto";
import { describe, expect, it } from "vite-plus/test";
import { getSequence, print } from "./web-harness";

const LIBVPX_FRAMES = [
  "7017009d012a2000200000470885858885848802020275ba24c1be2bf8bbfaddfc07a1e3417b61faed9413e03f84ff3efc5dff01bc45f667c007f457faefb3c7f01fe73d603fa29ea03fc07ac07f867f25f439fd33f801fd51fe9fee03fc2ff92fde95e20e471f503cccf5427c8bf22bf103d8cfe807880ff0ffc90fc92a001fed3f8cdb203fc07fb67f01fd8cf641fdd3f157fa07a00ff55fc80fa0afe2dfc4ffa67e52ff5dffffca45fac5ed7d7c2a03c3ddf1c7da591abb68a550e8ef807e1ff64573d0fefff84e7a847ff5b9def1efff9816f8f42c585d7f6ddf024e33c2b646d5fcfe50c5400616e3c753792d507d9a3d0232c8ab5ca56b721877ff35c3861495383b6d8f89ca61d4891d9e8e1dcde9f7da3a69e60c3dc310f5cdc5a4f371fecc1ffa1529103e8023ad6becd5d7ffdb460dc0c101320eb3fcc0b2e34382a5116d44cfc879fa919455a99a1aaff5c2a577ffa7f313aba48c92f3bf98014c98bf31632d4bc9050bf11d3d6e7d3b7ffe7f0b057a54b9316fdaf815f13fc0132ca91491fffb45c4c16b03a907003d15bf5fed9cf49802c8636a5c7fcde838fa489abd62ff364bdeafff4482783f38677a220cfff74bc82ae2ffc0beaa7399ffda9e95d2ac174d71a178ad3fd93d696e3d3c57f76eac8a3fd3ee893fced320982fd1ba67ffe7e66296756210ef79e870784fe482d6db2e2c4c762fcf3ffcf0023b87bfd4a42f0dc3b591fff3748c8a35db9b9f60bd1b219d26bde715a99d46245dfd0c57449345075e452122b42c6bff7bdfa476c9c3b6711e59e117feab20b57891283262d0bc574e24cc21b26d81318fffefe1759a5470a063d4e6d524142fae4546c1f7536c52594715f15e59ffc09c512daf4d747480df131febfe6cdf22d9c3f1a20586c5c0a52b979741dec3642232b6b15eff996af2dbd28fff4dd0a726c07437416d45dc0f54ed5662e258a56f77847b028a521cfb9add1a38222e9348d5ba34702fbcc051b2359c8fe00bef30146c8d6723f807febe40d7edbf8a80e113c194670a6b5e4d6468ca338534d3ffff62fa829f10fd16869ffffb17d414f887e8b40000",
  "b101000710ec00180018582ff400087000",
  "f101000710ec0018088af2da048edc0f63a0c71e2c06c0f0a4f04028f3b7ff21b8100ba8744bd5c74fa88702aedf0c5bd279ff488b3fe89c204d4000",
  "f101000b10ec001807cfa16d02476e007f98ca602679f274e6ea43506af155b258af74b11e55ed29fb5eea8ac929a0",
];
const FFMPEG_DIGESTS = [
  "0f4fe17c2e455737cde9ccba57c640e22e23b56c218d1aeba21a88c647676695",
  "0f4fe17c2e455737cde9ccba57c640e22e23b56c218d1aeba21a88c647676695",
  "dc1efba0dc74f96213913db3cbc37f0fe28aa61ddb7a08b91a457a3198bc07a4",
  "f1a0449b4fc6350e8b36f79c9412c05f91b99ba2fccfa28aebecff9e46bbb34a",
];
const RED = [255, 0, 0, 255];
const BLUE = [0, 0, 255, 255];

const getOctets = (text: string) => Uint8Array.from((text.match(/\d+/g) ?? []).map(Number));

const getPixels = (width: number, height: number, step: number) =>
  getSequence(
    Uint8Array.from(
      { length: width * height * 4 },
      (_value, index) => ((index >> 2) * step + (index & 3) * 40) % 256,
    ),
  );

const getSource = (step: number, options: { isKept: boolean }) =>
  `[width |-> 20, height |-> 18, quantizer |-> 20, isKept |-> ${options.isKept ? "TRUE" : "FALSE"},
    frame |-> VpFitted(VpShaded(${getPixels(10, 9, step)}, 10, 9), 20, 18)]`;

describe.each([
  { title: "the native VP8 codec", isNative: true },
  { title: "the TLA+ VP8 codec", isNative: false },
])("$title", (version) => {
  it("decodes the frames of libvpx as ffmpeg does", async () => {
    const chunks = LIBVPX_FRAMES.map((frame) => getSequence(Buffer.from(frame, "hex")));
    const frames = await print(
      chunks.map(
        (_chunk, index) =>
          `LET Step(got, bytes) == VpDecode(got.memory, bytes)
           IN FoldLeftSeq(WebFold(Step, [memory |-> Absent], <<${chunks.slice(0, index + 1).join(", ")}>>).frame.pages)`,
      ),
      { isNative: version.isNative },
    );
    expect(
      frames.map((frame) => createHash("sha256").update(getOctets(frame)).digest("hex")),
    ).toEqual(FFMPEG_DIGESTS);
  });

  it("refuses broken frames", async () => {
    const key = Buffer.from(LIBVPX_FRAMES[0], "hex");
    const results = await print(
      [
        `VpDecode(Absent, <<>>)`,
        `VpDecode(Absent, ${getSequence(Buffer.from(LIBVPX_FRAMES[1], "hex"))})`,
        `VpDecode(Absent, ${getSequence(key.subarray(0, 40))})`,
        `VpDecode(Absent, ${getSequence(Buffer.concat([key.subarray(0, 3), key]))})`,
      ].map((expression) => `${expression} = Absent`),
      { isNative: version.isNative },
    );
    expect(results).toEqual(["TRUE", "TRUE", "TRUE", "TRUE"]);
  });

  it("decodes what it encodes, also without the frames that no other builds on", async () => {
    const results = await print(
      [
        `LET one == VpEncode(Absent, ${getSource(7, { isKept: true })})
             two == VpEncode(one.frame, ${getSource(9, { isKept: false })})
             three == VpEncode(one.frame, ${getSource(8, { isKept: true })})
             first == VpDecode(Absent, one.bytes)
             second == VpDecode(first.memory, two.bytes)
         IN <<first.frame = one.frame, second.frame = two.frame,
              VpDecode(second.memory, three.bytes).frame = three.frame,
              VpDecode(first.memory, three.bytes).frame = three.frame>>`,
      ],
      { isNative: version.isNative },
    );
    expect(results).toEqual(["<<TRUE, TRUE, TRUE, TRUE>>"]);
  });

  it("turns pixels into the planes of BT.601 and scales them", async () => {
    const pixels = getSequence(Uint8Array.from([...RED, ...RED, ...BLUE, ...RED, ...RED, ...BLUE]));
    const [shaded, wide] = await print(
      [
        `LET planes == VpShaded(${pixels}, 3, 2) IN [i \\in 1..3 |-> planes[i].bytes]`,
        `SubSeq(VpFitted(<<[width |-> 2, height |-> 1, bytes |-> <<0, 160>>],
                           [width |-> 1, height |-> 1, bytes |-> <<7>>],
                           [width |-> 1, height |-> 1, bytes |-> <<9>>]>>, 8, 2).pages[1], 1, 16)`,
      ],
      { isNative: version.isNative },
    );
    expect(shaded).toBe("<<<<82, 82, 41, 82, 82, 41>>, <<90, 240>>, <<240, 110>>>>");
    expect([...getOctets(wide)]).toEqual([
      0, 0, 20, 60, 100, 140, 160, 160, 160, 160, 160, 160, 160, 160, 160, 160,
    ]);
  });
});
