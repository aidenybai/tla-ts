import { add, cross, scaled, vec, type Vec3 } from "@/lib/sandbox-figure";

export interface CompassShape {
  points: string;
  fill: string;
  opacity: number;
}

const FAR = 18;
const TIP = 1.1;
const END = 3.9;
const WIDE = 1.1;
const GAP = 0.95;
const LIGHT = [-0.3, 0.72, 0.6];
const SIDE = [0.6, 0.9];
const FACE = 0.42;
const NEUTRAL = 0.5;
const RIM_STEPS = 16;
const AXES = [
  { name: "x", way: vec(1, 0, 0), tone: [229, 72, 77] },
  { name: "y", way: vec(0, 1, 0), tone: [70, 200, 90] },
  { name: "z", way: vec(0, 0, 1), tone: [64, 130, 255] },
];

const getDot = (first: Vec3, second: Vec3) =>
  first.x * second.x + first.y * second.y + first.z * second.z;
const getUnit = (vector: Vec3) => scaled(vector, 1 / Math.hypot(vector.x, vector.y, vector.z));

const getHull = (spots: number[][]) => {
  const sorted = spots.toSorted((left, right) => left[0] - right[0] || left[1] - right[1]);
  const getTurn = (pivot: number[], first: number[], second: number[]) =>
    (first[0] - pivot[0]) * (second[1] - pivot[1]) - (first[1] - pivot[1]) * (second[0] - pivot[0]);
  const getHalf = (run: number[][]) => {
    const edge: number[][] = [];
    for (const spot of run) {
      while (edge.length > 1 && getTurn(edge[edge.length - 2], edge[edge.length - 1], spot) <= 0)
        edge.pop();
      edge.push(spot);
    }
    return edge.slice(0, -1);
  };
  return [...getHalf(sorted), ...getHalf(sorted.toReversed())];
};

const getOutline = (spots: number[][]) =>
  spots.map((spot) => `${spot[0].toFixed(3)},${spot[1].toFixed(3)}`).join(" ");

export const getCompass = (eye: Vec3, target: Vec3) => {
  const ahead = getUnit(add(target, scaled(eye, -1)));
  const right = getUnit(cross(ahead, vec(0, 1, 0)));
  const up = cross(right, ahead);
  const lens = scaled(ahead, -FAR);
  const toLight = getUnit(
    add(add(scaled(right, LIGHT[0]), scaled(up, LIGHT[1])), scaled(ahead, -LIGHT[2])),
  );
  const getSpot = (point: Vec3) => {
    const size = FAR / (FAR + getDot(point, ahead));
    return [getDot(point, right) * size, -getDot(point, up) * size];
  };
  const getLit = (normal: Vec3) => (getDot(normal, toLight) + 1) / 2;
  const isFacing = (normal: Vec3, from: Vec3) => getDot(normal, add(lens, scaled(from, -1))) > 0;

  const base = NEUTRAL * (1 - FACE);
  const corners = [-1, 1].flatMap((signX) =>
    [-1, 1].flatMap((signY) => [-1, 1].map((signZ) => getSpot(vec(signX, signY, signZ)))),
  );
  const box: CompassShape[] = [
    { points: getOutline(getHull(corners)), fill: "white", opacity: base },
  ];
  const pieces = [{ depth: 0, shapes: box }];
  for (const [axisIndex, axis] of AXES.entries()) {
    const first = AXES[(axisIndex + 1) % 3].way;
    const second = AXES[(axisIndex + 2) % 3].way;
    for (const side of [-1, 1]) {
      const normal = scaled(axis.way, side);
      if (isFacing(normal, normal)) {
        const light = NEUTRAL * (1 - FACE * (1 - getLit(normal)) ** 1.1);
        box.push({
          points: getOutline(
            [
              [-1, -1],
              [1, -1],
              [1, 1],
              [-1, 1],
            ].map((corner) =>
              getSpot(add(normal, add(scaled(first, corner[0]), scaled(second, corner[1])))),
            ),
          ),
          fill: "white",
          opacity: (light - base) / (1 - base),
        });
      }
      const end = scaled(normal, END);
      const rim = Array.from({ length: RIM_STEPS }, (_value, step) => {
        const angle = (step / RIM_STEPS) * Math.PI * 2;
        return getSpot(
          add(
            end,
            add(scaled(first, WIDE * Math.cos(angle)), scaled(second, WIDE * Math.sin(angle))),
          ),
        );
      });
      const toLens = add(lens, scaled(end, -1));
      const across = add(toLens, scaled(axis.way, -getDot(toLens, axis.way)));
      const shade =
        SIDE[0] +
        (SIDE[1] - SIDE[0]) *
          getLit(Math.hypot(across.x, across.y, across.z) > 1e-3 ? getUnit(across) : normal);
      const getFill = (light: number): CompassShape =>
        side > 0
          ? {
              points: "",
              fill: `rgb(${axis.tone.map((channel) => Math.round(channel * light)).join(" ")})`,
              opacity: 1,
            }
          : { points: "", fill: "white", opacity: NEUTRAL * light };
      const shapes = [
        { ...getFill(shade), points: getOutline(getHull([...rim, getSpot(scaled(normal, TIP))])) },
      ];
      if (isFacing(normal, end)) shapes.push({ ...getFill(1), points: getOutline(rim) });
      pieces.push({ depth: getDot(scaled(normal, (TIP + END) / 2), ahead), shapes });
    }
  }
  return {
    shapes: pieces
      .toSorted((left, right) => right.depth - left.depth)
      .flatMap((piece) => piece.shapes),
    letters: AXES.map((axis) => ({
      name: axis.name,
      at: getSpot(scaled(axis.way, END + GAP)),
    })),
  };
};
