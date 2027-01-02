import { expect, it } from "vite-plus/test";
import { getSequence, print } from "./web-harness";

// https://github.com/web-platform-tests/wpt/blob/master/images/anim-rgb.gif
const MOVING_GIF =
  "R0lGODlhZAAyAPAAAP8AAAAAACH/C05FVFNDQVBFMi4wAwEAAAAh+QQAAgAAACwAAAAAZAAyAAACTYSPqcvtD6OctNqLs968+w+G4kiW5omm6sq27gvH8kzX9o3n+s73/g8MCofEovGITCqXzKbzCY1Kp9Sq9YrNarfcrvcLDovH5LL5bCsAACH5BAAUAAAALAAAAABkADIAgAD/AAAAAAJNhI+py+0Po5y02ouz3rz7D4biSJbmiabqyrbuC8fyTNf2jef6zvf+DwwKh8Si8YhMKpfMpvMJjUqn1Kr1is1qt9yu9wsOi8fksvlsKwAAIfkEAOgDAAAsAAAAAGQAMgCAAAD/AAAAAk2Ej6nL7Q+jnLTai7PevPsPhuJIluaJpurKtu4Lx/JM1/aN5/rO9/4PDAqHxKLxiEwql8ym8wmNSqfUqvWKzWq33K73Cw6Lx+Sy+WwrAAA7";

const getFilm = (octets: Uint8Array) =>
  `FilmOf([isVector |-> FALSE, bytes |-> ${getSequence(octets)}])`;

it("shows the frame of an image that its time is in", async () => {
  const film = getFilm(Buffer.from(MOVING_GIF, "base64"));
  const getCount = (place: number, loops: string) =>
    `Len(FilmShown([${film} EXCEPT !.loops = ${loops}], NumFromInt(${place})))`;
  const places = [0, 19, 20, 219, 220, 10219, 10220, 10240];
  expect(
    await print(
      places.map((place) => getCount(place, "PosInf")),
      { isNative: true },
    ),
  ).toEqual(["1", "1", "2", "2", "3", "3", "1", "2"]);
  expect(await print([getCount(10240, "PosZero")], { isNative: true })).toEqual(["3"]);
});

it("has no frames for an image that doesn't move", async () => {
  const file = Buffer.from(MOVING_GIF, "base64");
  const still = file.subarray(0, file.indexOf(Buffer.of(33, 249, 4, 0, 20)));
  expect(await print([`${getFilm(still)} = Absent`], { isNative: true })).toEqual(["TRUE"]);
});

it("goes on with a paused animation from where it stopped", async () => {
  const getPlace = (way: string) =>
    `FilmPlace([way |-> N("${way}"), start |-> NumFromInt(40), held |-> NumFromInt(7)], NumFromInt(100))`;
  const checks = [
    `${getPlace("normal")} = NumFromInt(60)`,
    `${getPlace("running")} = NumFromInt(60)`,
    `${getPlace("paused")} = NumFromInt(7)`,
  ];
  expect(await print(checks, { isNative: true })).toEqual(["TRUE", "TRUE", "TRUE"]);
});

it("tells a moving SVG image by its animation elements", async () => {
  const getMoves = (body: string) =>
    `FilmMoves([isVector |-> TRUE, bytes |-> N("<svg>${body}</svg>")])`;
  expect(
    await print([getMoves("<rect><animate/></rect>"), getMoves("<rect/>")], { isNative: true }),
  ).toEqual(["TRUE", "FALSE"]);
});

// https://w3c.github.io/svgwg/svg2-draft/linking.html#SVGFragmentIdentifiersDefinitions
it.each([
  ["t=npt:3,3.01", "", 3000],
  ["t=0:01:10", "", 70_000],
  ["leaf&t=2", "leaf", 2000],
  ["leaf", "leaf", 0],
  ["t=soon", "", 0],
])("reads the view and the time of #%s", async (fragment, view, start) => {
  const aim = `VectorAim(N("http://a.test/b.svg#${fragment}"))`;
  const checks = [`${aim}.view = N("${view}")`, `${aim}.start = NumFromInt(${start})`];
  expect(await print(checks, { isNative: true })).toEqual(["TRUE", "TRUE"]);
});
