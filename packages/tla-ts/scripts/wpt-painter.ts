interface Clip {
  quad: number[];
  size: number[];
  radii: number[];
}

interface Outline {
  isEvenOdd: boolean;
  loops: number[][];
}

interface SketchRow {
  key: number[];
  quad: number[];
  size: number[];
  clips: Clip[];
  masks: Outline[];
  alpha: number;
  cover: string;
  color: string;
}

interface TextRow extends SketchRow {
  kind: "text";
  letters: string;
  font: string;
  isAhem: boolean;
  isTall: boolean;
  line: string;
}

interface BoxRow extends SketchRow {
  kind: "root" | "body" | "box";
  fill: string;
  area: string;
  radii: number[];
  outline: Outline | null;
  borders: number[];
  paddings: number[];
  styles: string[];
  colors: string[];
  rest: string;
}

type Row = TextRow | BoxRow;

type Color = { kind: "plain"; value: number; alpha: number } | { kind: "unknown"; what: string };

export type Comparison =
  | { kind: "same" }
  | { kind: "different"; pixels: number; difference: number; pointX: number; pointY: number }
  | { kind: "unknown"; what: string };

export interface Picture {
  pixels: Float64Array;
  unknown: Map<number, string>;
}

export const WIDTH = 800;
export const HEIGHT = 600;
const WHITE = 0xffffff;
const FIRST_LETTER_INK = 2 ** 24;
const EDGE = 1e-6;

const getHash = (text: string) => {
  let hash = 2_166_136_261;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 16_777_619) >>> 0;
  }
  return hash;
};

const parseColor = (text: string, current = ""): Color => {
  if (text === "currentcolor") return parseColor(current);
  if (text === "transparent" || text === "") return { kind: "plain", value: 0, alpha: 0 };
  const channels = /^rgba?\((\d+), (\d+), (\d+)(?:, ([\d.]+))?\)$/.exec(text);
  return channels === null
    ? { kind: "unknown", what: text }
    : {
        kind: "plain",
        value: Number(channels[1]) * 65_536 + Number(channels[2]) * 256 + Number(channels[3]),
        alpha: Number(channels[4] ?? 1),
      };
};

const mixChannel = (top: number, below: number, alpha: number, unit: number) =>
  Math.round(
    (Math.floor(top / unit) % 256) * alpha + (Math.floor(below / unit) % 256) * (1 - alpha),
  ) * unit;

const putInk = (picture: Picture, spot: number, ink: number, alpha: number) => {
  const below = picture.pixels[spot];
  if (alpha === 1) {
    picture.pixels[spot] = ink;
    return;
  }
  if (alpha === 0) return;
  if (ink >= 0 && ink < FIRST_LETTER_INK && below >= 0 && below < FIRST_LETTER_INK) {
    picture.pixels[spot] =
      mixChannel(ink, below, alpha, 65_536) +
      mixChannel(ink, below, alpha, 256) +
      mixChannel(ink, below, alpha, 1);
    return;
  }
  const mixed = getHash(`${ink} ${below} ${alpha}`);
  if (ink >= 0 && below >= 0) {
    picture.pixels[spot] = FIRST_LETTER_INK + mixed;
    return;
  }
  const what = picture.unknown.get(ink) ?? picture.unknown.get(below) ?? "a mix of colors";
  picture.pixels[spot] = -1 - mixed;
  picture.unknown.set(-1 - mixed, what);
};

const getUnknownInk = (picture: Picture, what: string, row: Row) => {
  const ink = -1 - getHash(`${what} ${row.quad.join(" ")}`);
  picture.unknown.set(ink, what);
  return ink;
};

const isInOutline = (outline: Outline, pointX: number, pointY: number) => {
  let winding = 0;
  for (const loop of outline.loops) {
    for (let index = 0; index < loop.length; index += 2) {
      const next = (index + 2) % loop.length;
      const fromY = loop[index + 1];
      const toY = loop[next + 1];
      if (fromY <= pointY === toY <= pointY) continue;
      const cross = loop[index] + ((pointY - fromY) / (toY - fromY)) * (loop[next] - loop[index]);
      if (cross > pointX) winding += toY > fromY ? 1 : -1;
    }
  }
  return outline.isEvenOdd ? winding % 2 !== 0 : winding !== 0;
};

const isInCorners = (gaps: readonly number[], radii: readonly number[]) => {
  for (let corner = 0; corner < 4; corner += 1) {
    const width = radii[corner * 2];
    const height = radii[corner * 2 + 1];
    if (width <= 0 || height <= 0) continue;
    const across = 1 - gaps[corner === 0 || corner === 3 ? 3 : 1] / width;
    const down = 1 - gaps[corner < 2 ? 0 : 2] / height;
    if (across > 0 && down > 0 && across * across + down * down > 1) return false;
  }
  return true;
};

interface Placement {
  across: number;
  down: number;
}

const getPlacement = (box: Clip | Row, pointX: number, pointY: number): Placement | undefined => {
  const quad = box.quad;
  const determinant =
    (quad[2] - quad[0]) * (quad[7] - quad[1]) - (quad[3] - quad[1]) * (quad[6] - quad[0]);
  if (Math.abs(determinant) < EDGE) return undefined;
  const across =
    ((pointX - quad[0]) * (quad[7] - quad[1]) - (pointY - quad[1]) * (quad[6] - quad[0])) /
    determinant;
  const down =
    ((pointY - quad[1]) * (quad[2] - quad[0]) - (pointX - quad[0]) * (quad[3] - quad[1])) /
    determinant;
  return across < -EDGE || across >= 1 - EDGE || down < -EDGE || down >= 1 - EDGE
    ? undefined
    : { across: across * box.size[0], down: down * box.size[1] };
};

const getGaps = (box: Clip | Row, place: Placement) => [
  place.down,
  box.size[0] - place.across,
  box.size[1] - place.down,
  place.across,
];

const isInClip = (clip: Clip, pointX: number, pointY: number) => {
  const place = getPlacement(clip, pointX, pointY);
  return place !== undefined && isInCorners(getGaps(clip, place), clip.radii);
};

const visitPixels = (row: Row, onPixel: (spot: number, across: number, down: number) => void) => {
  const cornersAcross = row.quad.filter((_value, index) => index % 2 === 0);
  const cornersDown = row.quad.filter((_value, index) => index % 2 === 1);
  const firstX = Math.max(0, Math.floor(Math.min(...cornersAcross)));
  const lastX = Math.min(WIDTH - 1, Math.ceil(Math.max(...cornersAcross)));
  const firstY = Math.max(0, Math.floor(Math.min(...cornersDown)));
  const lastY = Math.min(HEIGHT - 1, Math.ceil(Math.max(...cornersDown)));
  for (let pixelY = firstY; pixelY <= lastY; pixelY += 1) {
    for (let pixelX = firstX; pixelX <= lastX; pixelX += 1) {
      const pointX = pixelX + 0.5;
      const pointY = pixelY + 0.5;
      const place = getPlacement(row, pointX, pointY);
      if (place === undefined) continue;
      if (!row.clips.every((clip) => isInClip(clip, pointX, pointY))) continue;
      if (!row.masks.every((mask) => isInOutline(mask, pointX, pointY))) continue;
      if (row.kind !== "text" && row.outline !== null && !isInOutline(row.outline, pointX, pointY))
        continue;
      onPixel(pixelY * WIDTH + pixelX, place.across, place.down);
    }
  }
};

const getInk = (picture: Picture, color: Color, row: Row) =>
  color.kind === "plain" ? color.value : getUnknownInk(picture, color.what, row);

const getAlpha = (color: Color, row: Row) => (color.kind === "plain" ? color.alpha : 1) * row.alpha;

const NO_INK = new Set([" ", "\u00a0", "\u3000", "\u200b", "\u00ad", "\n", "\t", "\r"]);

const paintText = (picture: Picture, row: TextRow, hasBoxLetters: boolean) => {
  const letters = [...row.letters].filter((letter) => !/[\u200b\u00ad]/.test(letter));
  const color = parseColor(row.color);
  const alpha = getAlpha(color, row);
  const length = row.isTall ? row.size[1] : row.size[0];
  const advance = length / letters.length;
  const emSize = Number.parseFloat(row.font);
  if (row.line !== "none") {
    const ink = getUnknownInk(picture, `text-decoration-line: ${row.line}`, row);
    visitPixels(row, (spot) => putInk(picture, spot, ink, 1));
    return;
  }
  const inks = letters.map((letter, index) =>
    row.isAhem || hasBoxLetters
      ? getInk(picture, color, row)
      : FIRST_LETTER_INK +
        getHash(`${letter} ${row.font} ${row.color} ${row.quad.join(" ")} ${index * advance}`),
  );
  visitPixels(row, (spot, across, down) => {
    const along = row.isTall ? down : across;
    const from = row.isTall ? row.size[0] - across : down;
    const index = Math.min(letters.length - 1, Math.floor((along + EDGE) / advance));
    const letter = letters[index];
    if (NO_INK.has(letter)) return;
    if (row.isAhem) {
      if (along - index * advance >= emSize) return;
      if (letter === "p" && from < emSize * 0.8) return;
      if (letter === "\u00c9" && from >= emSize * 0.8) return;
    }
    putInk(picture, spot, inks[index], alpha);
  });
};

const getInsets = (row: BoxRow) => {
  if (row.area === "border-box") return [0, 0, 0, 0];
  return row.borders.map(
    (border, side) => border + (row.area === "content-box" ? row.paddings[side] : 0),
  );
};

const getInnerRadii = (radii: readonly number[], insets: readonly number[]) =>
  radii.map((radius, index) => {
    const corner = index >> 1;
    const isAcross = index % 2 === 0;
    const isFirst = isAcross ? corner === 0 || corner === 3 : corner < 2;
    const side = isAcross ? (isFirst ? 3 : 1) : isFirst ? 0 : 2;
    return Math.max(0, radius - insets[side]);
  });

const isWithinInsets = (
  gaps: readonly number[],
  insets: readonly number[],
  radii: readonly number[],
) =>
  gaps.every((gap, side) => gap >= insets[side] - EDGE) &&
  isInCorners(
    gaps.map((gap, side) => gap - insets[side]),
    radii,
  );

const paintBox = (picture: Picture, row: BoxRow, hasFill: boolean) => {
  const fill = parseColor(row.fill, row.color);
  const fillInk = getInk(picture, fill, row);
  const fillAlpha = hasFill ? getAlpha(fill, row) : 0;
  const insets = getInsets(row);
  const areaRadii = getInnerRadii(row.radii, insets);
  const paddingRadii = getInnerRadii(row.radii, row.borders);
  const sides = row.colors.map((text) => parseColor(text, row.color));
  const inks = sides.map((side, index) =>
    row.styles[index] === "solid"
      ? getInk(picture, side, row)
      : getUnknownInk(picture, `border-style: ${row.styles[index]}`, row),
  );
  const hasBorder = row.borders.some((border) => border > 0);
  const restInk = row.rest === "" ? undefined : getUnknownInk(picture, row.rest, row);
  if (fillAlpha === 0 && !hasBorder && restInk === undefined) return;
  visitPixels(row, (spot, across, down) => {
    if (restInk !== undefined) {
      putInk(picture, spot, restInk, 1);
      return;
    }
    const gaps = getGaps(row, { across, down });
    if (!isInCorners(gaps, row.radii)) return;
    if (isWithinInsets(gaps, insets, areaRadii)) putInk(picture, spot, fillInk, fillAlpha);
    if (!hasBorder || isWithinInsets(gaps, row.borders, paddingRadii)) return;
    let nearest = 0;
    let share = Number.POSITIVE_INFINITY;
    for (let side = 0; side < 4; side += 1) {
      const part =
        row.borders[side] === 0
          ? Number.POSITIVE_INFINITY
          : (gaps[side] + EDGE) / row.borders[side];
      if (part < share) {
        nearest = side;
        share = part;
      }
    }
    putInk(picture, spot, inks[nearest], getAlpha(sides[nearest], row));
  });
};

const compareKeys = (left: Row, right: Row) => {
  const size = Math.min(left.key.length, right.key.length);
  for (let index = 0; index < size; index += 1) {
    if (left.key[index] !== right.key[index]) return left.key[index] - right.key[index];
  }
  return left.key.length - right.key.length;
};

const isPlain = (row: BoxRow) =>
  parseColor(row.fill, row.color).kind === "plain" && row.rest === "";

const isClear = (row: BoxRow) => {
  const fill = parseColor(row.fill, row.color);
  return isPlain(row) && fill.kind === "plain" && fill.alpha === 0;
};

export const paintSketch = (sketch: string, hasBoxLetters = false): Picture => {
  const rows: Row[] = JSON.parse(sketch);
  const picture: Picture = {
    pixels: new Float64Array(WIDTH * HEIGHT).fill(WHITE),
    unknown: new Map(),
  };
  const boxes = rows.filter((row) => row.kind !== "text");
  const root = boxes.find((row) => row.kind === "root");
  const holder =
    root === undefined || !isClear(root) ? root : boxes.find((row) => row.kind === "body");
  if (holder !== undefined) {
    const fill = parseColor(holder.fill, holder.color);
    const ink = getInk(picture, fill, holder);
    for (let spot = 0; spot < picture.pixels.length; spot += 1) {
      putInk(picture, spot, ink, getAlpha(fill, holder));
    }
  }
  for (const row of rows.toSorted(compareKeys)) {
    if (row.cover !== "") {
      const ink = getUnknownInk(picture, row.cover, row);
      visitPixels(row, (spot) => putInk(picture, spot, ink, 1));
    } else if (row.kind === "text") paintText(picture, row, hasBoxLetters);
    else paintBox(picture, row, row !== holder);
  }
  return picture;
};

const getDifference = (ink: number, other: number) =>
  ink >= FIRST_LETTER_INK || other >= FIRST_LETTER_INK
    ? 255
    : Math.max(
        ...[65_536, 256, 1].map((unit) =>
          Math.abs((Math.floor(ink / unit) % 256) - (Math.floor(other / unit) % 256)),
        ),
      );

export const compareSketches = (test: string, reference: string): Comparison => {
  const painted = paintSketch(test);
  const wanted = paintSketch(reference);
  let count = 0;
  let first = 0;
  let difference = 0;
  for (let spot = 0; spot < painted.pixels.length; spot += 1) {
    const ink = painted.pixels[spot];
    const other = wanted.pixels[spot];
    if (ink === other) continue;
    if (ink < 0 || other < 0) {
      const what = painted.unknown.get(ink) ?? wanted.unknown.get(other) ?? "";
      return { kind: "unknown", what };
    }
    if (count === 0) first = spot;
    count += 1;
    difference = Math.max(difference, getDifference(ink, other));
  }
  return count === 0
    ? { kind: "same" }
    : {
        kind: "different",
        pixels: count,
        difference,
        pointX: first % WIDTH,
        pointY: Math.floor(first / WIDTH),
      };
};
