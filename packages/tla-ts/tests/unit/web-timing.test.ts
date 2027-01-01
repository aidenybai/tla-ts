import { describe, expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getNumbers = (numbers: readonly number[]) =>
  `<<${numbers.map((number) => `NumFromInt(${number})`).join(", ")}>>`;

const getRects = (rects: readonly (readonly number[])[]) =>
  `<<${rects.map(getNumbers).join(", ")}>>`;

const showNumbers = (tuple: string) => `[index \\in DOMAIN ${tuple} |-> NumToInt(${tuple}[index])]`;

describe("what moved in a frame", () => {
  it("counts the area of rectangles that overlap once", async () => {
    const areas = await print(
      [
        [[0, 0, 10, 10]],
        [
          [0, 0, 10, 10],
          [5, 5, 15, 15],
        ],
        [
          [0, 0, 10, 10],
          [2, 2, 4, 4],
        ],
        [
          [0, 0, 10, 10],
          [10, 0, 20, 10],
        ],
      ].map((rects) => `NumToInt(ShiftArea(${getRects(rects)}))`),
      { isNative: true },
    );
    expect(areas).toEqual(["100", "175", "100", "200"]);
  });

  it("cuts out what other rectangles cover", async () => {
    const left = await print(
      [
        [[0, 0, 10, 10]],
        [[0, 0, 10, 4]],
        [[2, 2, 8, 8]],
        [[20, 20, 30, 30]],
        [
          [0, 0, 5, 10],
          [5, 0, 10, 10],
        ],
      ].map(
        (others) =>
          `NumToInt(ShiftArea(ShiftCut(${getRects([[0, 0, 10, 10]])}, ${getRects(others)})))`,
      ),
      { isNative: true },
    );
    expect(left).toEqual(["0", "60", "64", "100", "0"]);
  });
});

describe("what a frame shows of an image", () => {
  it("fits an image into its element as object-fit says", async () => {
    const sizes = await print(
      ["fill", "contain", "cover", "none", "scale-down"].map((fit) =>
        showNumbers(
          `SightFit(N("${fit}"), [width |-> NumFromInt(40), height |-> NumFromInt(20)], ${getNumbers([100, 100])})`,
        ),
      ),
      { isNative: true },
    );
    expect(sizes).toEqual([
      "<<100, 100>>",
      "<<100, 50>>",
      "<<200, 100>>",
      "<<40, 20>>",
      "<<40, 20>>",
    ]);
  });

  it("knows the colors that show nothing", async () => {
    const answers = await print(
      [
        "transparent",
        "rgba(0, 0, 0, 0)",
        "color(srgb 0 0 0 / 0)",
        "rgb(0, 0, 0)",
        "rgba(0, 0, 0, 0.5)",
      ].map((color) => `SightIsClear(N("${color}"))`),
      { isNative: true },
    );
    expect(answers).toEqual(["TRUE", "TRUE", "TRUE", "FALSE", "FALSE"]);
  });
});

describe("a user's interactions", () => {
  it("numbers them in steps of seven from the page's start", async () => {
    const ids = await print(
      [
        "DeedNext([DeedStart EXCEPT !.first = 100]).id",
        "DeedNext(DeedNext([DeedStart EXCEPT !.first = 100]).d).id",
      ],
      { isNative: true },
    );
    expect(ids).toEqual(["107", "114"]);
  });

  it("names the entries that waited for an interaction", async () => {
    const ids = await print(
      [
        "[index \\in 1..2 |-> DeedNamed([DeedStart EXCEPT !.list = <<[key |-> 1, id |-> 0], [key |-> 2, id |-> Absent]>>], 2, 107).list[index].id]",
      ],
      { isNative: true },
    );
    expect(ids).toEqual(["<<0, 107>>"]);
  });

  it("takes the later of two changes of a node", async () => {
    const counts = await print(
      [
        "TrailLater([count |-> 1], [count |-> 2]).count",
        "TrailLater([count |-> 3], [count |-> 2]).count",
        "TrailLater(Absent, [count |-> 2]).count",
        "TrailLater([count |-> 3], Absent).count",
        "TrailLater(Absent, Absent) = Absent",
      ],
      { isNative: true },
    );
    expect(counts).toEqual(["2", "3", "2", "3", "TRUE"]);
  });
});

describe.each([
  { title: "the native search", isNative: true },
  { title: "the TLA+ search", isNative: false },
])("$title", (version) => {
  it("finds text in other text", async () => {
    const places = await print(
      [
        'FetchFind(N("abcabc"), N("abc"), 1)',
        'FetchFind(N("abcabc"), N("abc"), 2)',
        'FetchFind(N("abcabc"), N("abcd"), 1)',
        'FetchFind(N("aab"), N("ab"), 1)',
        'FetchFind(N("abc"), N("c"), 4)',
        'FetchFind(N("ab"), N("abc"), 1)',
      ],
      { isNative: version.isNative },
    );
    expect(places).toEqual(["1", "4", "0", "2", "0", "0"]);
  });
});
