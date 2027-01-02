import { describe, expect, it } from "vite-plus/test";
import { getSequence, print } from "./web-harness";

const getUnits = (text: string) => getSequence(Buffer.from(text));

const getText = (printed: string) =>
  String.fromCharCode(...(printed.match(/\d+/g) ?? []).map(Number));

const TYPES = [
  { type: "", isSupported: true, isDeferred: true },
  { type: "video/webm", isSupported: true, isDeferred: true },
  { type: "video/webm; codecs=vp8", isSupported: true, isDeferred: true },
  { type: 'video/webm; codecs="VP8.0, pcm"', isSupported: true, isDeferred: true },
  { type: "audio/x-matroska;codecs=pcm", isSupported: true, isDeferred: true },
  { type: "audio/webm;codecs=vp8", isSupported: false, isDeferred: false },
  { type: "audio/webm;codecs=opus", isSupported: false, isDeferred: false },
  { type: "video/webm;codecs=av02", isSupported: false, isDeferred: true },
  { type: 'video/webm;codecs="av02,opus"', isSupported: false, isDeferred: false },
  { type: 'audio/webm;codecs="pcm,pcm"', isSupported: false, isDeferred: false },
  { type: "video/mp4", isSupported: false, isDeferred: false },
  { type: "video/webm;", isSupported: false, isDeferred: false },
  { type: "webm", isSupported: false, isDeferred: false },
];

const RECORDINGS = [
  { given: "", hasSound: true, hasPicture: false, type: "audio/webm;codecs=pcm" },
  { given: "", hasSound: true, hasPicture: true, type: 'video/webm;codecs="vp8,pcm"' },
  { given: "video/matroska", hasSound: false, hasPicture: true, type: "video/matroska;codecs=vp8" },
  { given: "audio/webm", hasSound: false, hasPicture: true, type: "" },
  { given: "video/webm;codecs=vp8", hasSound: true, hasPicture: true, type: "" },
  {
    given: "video/webm; codecs=vp8",
    hasSound: false,
    hasPicture: true,
    type: "video/webm; codecs=vp8",
  },
];

const getBoolean = (isTrue: boolean) => (isTrue ? "TRUE" : "FALSE");

describe("the media recorder", () => {
  it("knows the types that it can write", async () => {
    const answers = await print(
      TYPES.map((sample) => {
        const units = getUnits(sample.type);
        return `<<MuxIsSupported(${units}, FALSE), MuxIsSupported(${units}, TRUE)>>`;
      }),
      { isNative: false },
    );
    expect(answers).toEqual(
      TYPES.map(
        (sample) => `<<${getBoolean(sample.isSupported)}, ${getBoolean(sample.isDeferred)}>>`,
      ),
    );
  });

  it("names the type of a recording by its tracks", async () => {
    const answers = await print(
      RECORDINGS.map((sample) => {
        const kinds = `${getBoolean(sample.hasSound)}, ${getBoolean(sample.hasPicture)}`;
        const type = `MuxTypeOf(${getUnits(sample.given)}, ${kinds})`;
        return `IF ${type} = Absent THEN <<>> ELSE ${type}`;
      }),
      { isNative: false },
    );
    expect(answers.map(getText)).toEqual(RECORDINGS.map((sample) => sample.type));
  });

  it("starts a cluster after 30 seconds", async () => {
    const clusters = await print(
      [
        `LET Chunk(at, isKey) == [at |-> at, number |-> 1, isKey |-> isKey, bytes |-> <<7>>]
         IN MuxClusters(<<Chunk(10, TRUE), Chunk(30010, FALSE), Chunk(30011, TRUE)>>, <<>>)`,
      ],
      { isNative: false },
    );
    expect(Buffer.from(getText(clusters[0] ?? ""), "latin1").toString("hex")).toBe(
      [
        "1f43b675 1000001d e7 10000004 0000000a",
        "a3 10000005 81 0000 80 07",
        "a3 10000005 81 7530 00 07",
        "1f43b675 10000013 e7 10000004 0000753b",
        "a3 10000005 81 0000 80 07",
      ]
        .join("")
        .replaceAll(" ", ""),
    );
  });

  it("orders the chunks of its tracks by time", async () => {
    const chunks = await print(
      [
        "MuxMerged(<<<<[at |-> 1], [at |-> 5]>>, <<>>, <<[at |-> 0], [at |-> 5], [at |-> 9]>>>>, <<>>)",
      ],
      { isNative: false },
    );
    expect(chunks[0]?.match(/\d+/g)).toEqual(["0", "1", "5", "5", "9"]);
  });

  it("weaves the samples of its channels", async () => {
    const samples = await print(
      [
        `LET memory == [first |-> 4, blocks |-> <<<<<<1, 2, 3, 4>>, <<5, 6, 7, 8>>>>, <<<<9, 10, 11, 12>>, <<13, 14, 15, 16>>>>>>]
         IN MuxHeard(memory, 4, 6, 4, 2)`,
      ],
      { isNative: false },
    );
    expect(samples[0]?.replaceAll(/\s/g, "")).toBe("<<<<3,4,9,10>>,<<7,8,13,14>>>>");
  });
});
