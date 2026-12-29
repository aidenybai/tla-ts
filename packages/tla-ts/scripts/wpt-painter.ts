import { getFrameLayer } from "./wpt-frames";
import type { Frame } from "./wpt-frames";
import { getContent, getDrawn, getLayers } from "./wpt-images";
import type { Backdrop, Layer, Picture } from "./wpt-images";
import { getColorShade, readColor } from "./wpt-colors";
import { getPaintShade } from "./wpt-paints";
import type { Drawing, Paint } from "./wpt-paints";
import { createVeil, getDrawingAlpha } from "./wpt-veils";
import type { ImagesVeil, Veil } from "./wpt-veils";

interface Clip {
  quad: number[];
  size: number[];
  radii: number[];
  /** The clip's edge from its corner, where a corner isn't round. */
  contour: number[] | null;
}

interface Outline {
  isEvenOdd: boolean;
  /** Whether the points outside of the loops are the ones that it holds. */
  isOutside: boolean;
  loops: number[][];
  masks: Mask[];
}

type Mask = Outline[];

interface SketchRow {
  key: number[];
  quad: number[];
  size: number[];
  clips: Clip[];
  masks: Mask[];
  veils: Veil[];
  alpha: number;
  cover: string;
  color: string;
}

interface TextRow extends SketchRow {
  kind: "text";
  letters: string;
  /** How wide each letter is in its font, or nothing where all are equally wide. */
  advances: number[];
  font: string;
  isAhem: boolean;
  isTall: boolean;
}

interface Content {
  source: string;
  paint: string;
  fit: string;
  position: string;
  drawing: Drawing | null;
}

interface BoxRow extends SketchRow {
  kind: "root" | "body" | "box";
  corner: readonly number[];
  fill: string;
  area: string;
  /** Where a background shows that moves with scrolled contents, as left, top, width and height. */
  ground: number[] | null;
  /** The edges of the border, the padding and the content from the box's corner, where a corner isn't round. */
  contours: number[][] | null;
  /** The loops that cut a shadow, from the box's corner. */
  hole: number[][] | null;
  radii: number[];
  borders: number[];
  paddings: number[];
  styles: string[];
  colors: string[];
  backdrop: Backdrop | null;
  frame: Frame | null;
  content: Content | null;
  rest: string;
}

interface ShapeRow extends SketchRow {
  kind: "shape";
  outline: Outline;
  paint: Paint;
}

export type ReadPicture = (url: string) => Picture | undefined;

type Row = TextRow | BoxRow | ShapeRow;

type Color = { kind: "plain"; value: number; alpha: number } | { kind: "unknown"; what: string };

export type Comparison =
  | { kind: "same" }
  | { kind: "different"; pixels: number; difference: number; pointX: number; pointY: number }
  | { kind: "unknown"; what: string };

interface Sample {
  across: number;
  down: number;
}

export interface Canvas {
  pixels: Float64Array;
  unknown: Map<number, string>;
  /** Where in each pixel its color is taken, across and down. */
  sample: Sample;
}

export const WIDTH = 800;
export const HEIGHT = 600;
const WHITE = 0xffffff;
const FIRST_LETTER_INK = 2 ** 24;
const EDGE = 1e-6;

const MIDDLE: Sample = { across: 0.499, down: 0.499 };

const SAMPLES_ACROSS = 4;

const ROW_SHIFT = 0.003;

const getHash = (text: string) => {
  let hash = 2_166_136_261;
  for (let index = 0; index < text.length; index += 1) {
    hash = Math.imul(hash ^ text.charCodeAt(index), 16_777_619) >>> 0;
  }
  return hash;
};

const parseColor = (text: string, current = ""): Color => {
  if (text === "currentcolor") return parseColor(current);
  if (text === "") return { kind: "plain", value: 0, alpha: 0 };
  const color = readColor(text);
  return color === undefined
    ? { kind: "unknown", what: text }
    : { kind: "plain", ...getColorShade(color) };
};

const mixChannel = (top: number, below: number, alpha: number, unit: number) =>
  Math.round(
    (Math.floor(top / unit) % 256) * alpha + (Math.floor(below / unit) % 256) * (1 - alpha),
  ) * unit;

const putInk = (canvas: Canvas, spot: number, ink: number, alpha: number) => {
  const below = canvas.pixels[spot];
  if (alpha === 1) {
    canvas.pixels[spot] = ink;
    return;
  }
  if (alpha === 0) return;
  if (ink >= 0 && ink < FIRST_LETTER_INK && below >= 0 && below < FIRST_LETTER_INK) {
    canvas.pixels[spot] =
      mixChannel(ink, below, alpha, 65_536) +
      mixChannel(ink, below, alpha, 256) +
      mixChannel(ink, below, alpha, 1);
    return;
  }
  const mixed = getHash(`${ink} ${below} ${alpha}`);
  if (ink >= 0 && below >= 0) {
    canvas.pixels[spot] = FIRST_LETTER_INK + mixed;
    return;
  }
  const what = canvas.unknown.get(ink) ?? canvas.unknown.get(below) ?? "a mix of colors";
  canvas.pixels[spot] = -1 - mixed;
  canvas.unknown.set(-1 - mixed, what);
};

const getUnknownInk = (canvas: Canvas, what: string, row: Row) => {
  const ink = -1 - getHash(`${what} ${row.quad.join(" ")}`);
  canvas.unknown.set(ink, what);
  return ink;
};

const getWinding = (loop: readonly number[], pointX: number, pointY: number) => {
  let winding = 0;
  for (let index = 0; index < loop.length; index += 2) {
    const next = (index + 2) % loop.length;
    const fromY = loop[index + 1];
    const toY = loop[next + 1];
    if (fromY <= pointY === toY <= pointY) continue;
    const cross = loop[index] + ((pointY - fromY) / (toY - fromY)) * (loop[next] - loop[index]);
    if (cross > pointX) winding += toY > fromY ? 1 : -1;
  }
  return winding;
};

const isInOutline = (outline: Outline, pointX: number, pointY: number) => {
  const winding = outline.loops.reduce((sum, loop) => sum + getWinding(loop, pointX, pointY), 0);
  return (outline.isEvenOdd ? winding % 2 !== 0 : winding !== 0) !== outline.isOutside;
};

const isInMask = (mask: Mask, pointX: number, pointY: number): boolean =>
  mask.some(
    (outline) =>
      isInOutline(outline, pointX, pointY) &&
      outline.masks.every((inner) => isInMask(inner, pointX, pointY)),
  );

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

const getSpread = (box: Clip | Row | ImagesVeil, pointX: number, pointY: number) => {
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
  return { across, down };
};

const isShare = (share: number) => share >= -EDGE && share < 1 - EDGE;

const getPlacement = (box: Clip | Row, pointX: number, pointY: number): Placement | undefined => {
  const spread = getSpread(box, pointX, pointY);
  return spread !== undefined && isShare(spread.across) && isShare(spread.down)
    ? { across: spread.across * box.size[0], down: spread.down * box.size[1] }
    : undefined;
};

type GetVeil = (pointX: number, pointY: number) => number;

const createRowVeil = (row: Row, readPicture: ReadPicture): GetVeil | undefined => {
  const veils = row.veils.map((veil): GetVeil | undefined => {
    if (veil.kind === "drawing") {
      return (pointX, pointY) => getDrawingAlpha(veil, pointX, pointY);
    }
    const getOwn = createVeil(veil, readPicture);
    if (getOwn === undefined) return undefined;
    return (pointX, pointY) => {
      const spread = getSpread(veil, pointX, pointY);
      return spread === undefined
        ? 0
        : getOwn(spread.across * veil.size[0], spread.down * veil.size[1]);
    };
  });
  const known = veils.filter((veil) => veil !== undefined);
  if (known.length < veils.length) return undefined;
  return (pointX, pointY) => known.reduce((product, getOwn) => product * getOwn(pointX, pointY), 1);
};

const getGaps = (box: Clip | Row, place: Placement) => [
  place.down,
  box.size[0] - place.across,
  box.size[1] - place.down,
  place.across,
];

const isInClip = (clip: Clip, pointX: number, pointY: number) => {
  const place = getPlacement(clip, pointX, pointY);
  if (place === undefined) return false;
  return clip.contour === null
    ? isInCorners(getGaps(clip, place), clip.radii)
    : getWinding(clip.contour, place.across, place.down) > 0;
};

const visitPixels = (
  canvas: Canvas,
  row: Row,
  getVeil: GetVeil,
  onPixel: (spot: number, across: number, down: number, veil: number) => void,
) => {
  const cornersAcross = row.quad.filter((_value, index) => index % 2 === 0);
  const cornersDown = row.quad.filter((_value, index) => index % 2 === 1);
  const firstX = Math.max(0, Math.floor(Math.min(...cornersAcross)));
  const lastX = Math.min(WIDTH - 1, Math.ceil(Math.max(...cornersAcross)));
  const firstY = Math.max(0, Math.floor(Math.min(...cornersDown)));
  const lastY = Math.min(HEIGHT - 1, Math.ceil(Math.max(...cornersDown)));
  for (let pixelY = firstY; pixelY <= lastY; pixelY += 1) {
    for (let pixelX = firstX; pixelX <= lastX; pixelX += 1) {
      const pointX = pixelX + canvas.sample.across;
      const pointY = pixelY + canvas.sample.down;
      const place = getPlacement(row, pointX, pointY);
      if (place === undefined) continue;
      if (!row.clips.every((clip) => isInClip(clip, pointX, pointY))) continue;
      if (!row.masks.every((mask) => isInMask(mask, pointX, pointY))) continue;
      if (row.kind === "shape" && !isInOutline(row.outline, pointX, pointY)) continue;
      onPixel(pixelY * WIDTH + pixelX, place.across, place.down, getVeil(pointX, pointY));
    }
  }
};

const getFullVeil = () => 1;

const getInk = (canvas: Canvas, color: Color, row: Row) =>
  color.kind === "plain" ? color.value : getUnknownInk(canvas, color.what, row);

const getAlpha = (color: Color, row: Row) => (color.kind === "plain" ? color.alpha : 1) * row.alpha;

const NO_INK_RE = /[\p{Zs}\u200b\u00ad\n\t\r]/u;

const HIDDEN_RE = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060\u2066-\u2069\ufeff]/;

const GLYPHS_RE = /[^\p{Mn}\p{Me}][\p{Mn}\p{Me}]*|[\p{Mn}\p{Me}]+/gsu;

const BULLET_RE = /[\u2022\u25e6\u25aa\u25b8\u25be]/;

const paintText = (canvas: Canvas, row: TextRow, hasBoxLetters: boolean, getVeil: GetVeil) => {
  const isShown = (letter: string) => !HIDDEN_RE.test(letter);
  const glyphs = row.letters.match(GLYPHS_RE) ?? [];
  const letters = glyphs.filter(isShown);
  const color = parseColor(row.color);
  const alpha = getAlpha(color, row);
  const length = row.isTall ? row.size[1] : row.size[0];
  let point = 0;
  const widths: number[] = [];
  for (const glyph of glyphs) {
    const count = [...glyph].length;
    const advances = row.advances.slice(point, point + count);
    point += count;
    if (isShown(glyph))
      widths.push(
        row.advances.length === 0 ? 1 : advances.reduce((sum, advance) => sum + advance, 0),
      );
  }
  const spare = length - widths.reduce((sum, width) => sum + width, 0);
  const starts = [0];
  for (const width of widths)
    starts.push(starts[starts.length - 1] + width + spare / letters.length);
  const getCorner = (along: number, side: number) => {
    const [start, end] = row.isTall ? [side, 3 - side] : [side * 3, side === 0 ? 1 : 2];
    return [0, 1]
      .map((axis) => {
        const near = row.quad[start * 2 + axis];
        return Math.round(near + ((row.quad[end * 2 + axis] - near) * along) / length);
      })
      .join(" ");
  };
  const emSize = Number.parseFloat(row.font);
  if (hasBoxLetters && BULLET_RE.test(row.letters)) {
    const ink = getUnknownInk(canvas, "a list's bullet", row);
    visitPixels(canvas, row, getVeil, (spot, _across, _down, veil) =>
      putInk(canvas, spot, ink, veil),
    );
    return;
  }
  const isBlank = (spot: number) => color.kind === "plain" && canvas.pixels[spot] === color.value;
  const inks = letters.map((letter, index) =>
    row.isAhem || hasBoxLetters
      ? getInk(canvas, color, row)
      : FIRST_LETTER_INK +
        getHash(
          `${letter.normalize("NFC")} ${row.font} ${row.color} ${getCorner(starts[index], 0)} ${getCorner(starts[index], 1)}`,
        ),
  );
  visitPixels(canvas, row, getVeil, (spot, across, down, veil) => {
    const along = row.isTall ? down : across;
    const from = row.isTall ? row.size[0] - across : down;
    let index = 0;
    while (index < letters.length - 1 && along + EDGE >= starts[index + 1]) index += 1;
    const letter = letters[index];
    if (NO_INK_RE.test(letter)) return;
    const isInEmBox = from >= emSize * 0.1 && from < emSize * 1.1;
    if (!row.isAhem && !hasBoxLetters && !isInEmBox) return;
    if (row.isAhem) {
      if (along - starts[index] >= emSize) return;
      if (letter === "p" && from < emSize * 0.8) return;
      if (letter === "\u00c9" && from >= emSize * 0.8) return;
    }
    if (!isBlank(spot)) putInk(canvas, spot, inks[index], alpha * veil);
  });
};

const getInsets = (row: BoxRow, area: string) => {
  if (area === "border-box") return [0, 0, 0, 0];
  return row.borders.map(
    (border, side) => border + (area === "content-box" ? row.paddings[side] : 0),
  );
};

const getImages = (row: BoxRow, readPicture: ReadPicture): Layer[] | string => {
  if (row.frame !== null) {
    const layer = getFrameLayer(row.frame, readPicture);
    return layer === undefined ? `border-image-source:${row.frame.image}` : [layer];
  }
  const layers =
    row.backdrop === null
      ? []
      : getLayers(
          { ...row.backdrop, images: row.backdrop.images.replaceAll("currentcolor", row.color) },
          readPicture,
        );
  if (layers === undefined) return `background-image:${row.backdrop?.images}`;
  return layers;
};

const getOwnContent = (row: BoxRow, readPicture: ReadPicture): Layer | string | undefined => {
  if (row.content === null) return undefined;
  if (row.content.paint !== "") {
    const backdrop = {
      images: row.content.paint,
      drawings: [],
      moorings: [],
      across: "0%",
      down: "0%",
      sizes: "auto",
      repeats: "no-repeat",
      origins: "content-box",
    };
    return getLayers(backdrop, readPicture)?.[0] ?? `a picture: ${row.content.paint}`;
  }
  const picture = readPicture(row.content.source);
  const content =
    row.content.drawing === null
      ? picture && getContent(picture, row.content.fit, row.content.position)
      : getDrawn(row.content.drawing, row.content.position);
  return content ?? `a picture: ${row.content.source.slice(0, 80)}`;
};

const paintLayer = (
  canvas: Canvas,
  row: BoxRow,
  layer: Layer,
  spot: number,
  across: number,
  down: number,
  veil: number,
) => {
  const insets = getInsets(row, layer.origin);
  const [left, top, width, height] = layer.mooring ?? [
    insets[3],
    insets[0],
    row.size[0] - insets[1] - insets[3],
    row.size[1] - insets[0] - insets[2],
  ];
  const shade = layer.getShade({ width, height }, across - left, down - top);
  if (shade !== undefined) putInk(canvas, spot, shade.value, shade.alpha * row.alpha * veil);
};

const AREAS = new Map([
  ["border-box", 0],
  ["content-box", 2],
]);

const isOnGround = (ground: BoxRow["ground"], across: number, down: number) =>
  ground === null ||
  (across >= ground[0] &&
    across < ground[0] + ground[2] &&
    down >= ground[1] &&
    down < ground[1] + ground[3]);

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

const BORDER_STYLES = new Set([
  "solid",
  "double",
  "dotted",
  "dashed",
  "inset",
  "outset",
  "groove",
  "ridge",
]);

const getSpacedGap = (length: number, dash: number, gap: number) => {
  const count = Math.floor((length + gap) / (dash + gap));
  const wide = (length - count * dash) / (count - 1);
  const narrow = (length - (count + 1) * dash) / count;
  return narrow <= 0 || (count > 1 && Math.abs(wide - gap) < Math.abs(narrow - gap))
    ? wide
    : narrow;
};

const isInStroke = (
  style: string,
  thickness: number,
  depth: number,
  along: number,
  length: number,
) => {
  if (style === "double") {
    const line = Math.max(1, Math.round(thickness / 3));
    return depth < line || depth >= thickness - line;
  }
  if (style !== "dotted" && style !== "dashed") return true;
  const isThick = thickness >= 3;
  const dash = style === "dotted" ? thickness : thickness * (isThick ? 2 : 3);
  const gap = style === "dotted" || isThick ? thickness : thickness * 2;
  const place = along % (dash + getSpacedGap(length, dash, gap));
  if (Number.isNaN(place)) return true;
  if (style === "dashed" || !isThick) return place < dash;
  return Math.hypot(place - thickness / 2, depth - thickness / 2) <= thickness / 2;
};

const isInShade = (style: string, side: number, share: number) => {
  const isTopOrLeft = side === 0 || side === 3;
  if (style === "inset") return isTopOrLeft;
  if (style === "outset") return !isTopOrLeft;
  if (style === "groove") return isTopOrLeft === share < 0.5;
  return style === "ridge" && isTopOrLeft === share >= 0.5;
};

const getShaded = (color: number) => {
  const channels = [65_536, 256, 1].map((unit) => Math.floor(color / unit) % 256);
  const most = Math.max(...channels) / 255;
  const factor = most === 0 ? 0 : Math.max(0, (most - 0.33) / most);
  return channels.reduce((sum, channel) => sum * 256 + Math.round(channel * factor), 0);
};

const paintBox = (
  canvas: Canvas,
  row: BoxRow,
  hasGround: boolean,
  readPicture: ReadPicture,
  getVeil: GetVeil,
) => {
  const fill = parseColor(row.fill, row.color);
  const fillInk = getInk(canvas, fill, row);
  const fillAlpha = hasGround ? getAlpha(fill, row) : 0;
  const insets = getInsets(row, row.area);
  const inner = getInsets(row, "content-box");
  const images = getImages(row, readPicture);
  const content = getOwnContent(row, readPicture);
  const areaRadii = getInnerRadii(row.radii, insets);
  const innerRadii = getInnerRadii(row.radii, inner);
  const paddingRadii = getInnerRadii(row.radii, row.borders);
  const contours = row.contours;
  const hole = row.hole;
  const own = AREAS.get(row.area) ?? 1;
  const sides = row.colors.map((text) => parseColor(text, row.color));
  const inks = sides.map((side, index) =>
    BORDER_STYLES.has(row.styles[index])
      ? getInk(canvas, side, row)
      : getUnknownInk(canvas, `border-style: ${row.styles[index]}`, row),
  );
  const hasBorder = row.borders.some((border) => border > 0);
  const rest = [row.rest, images, content].find((one) => typeof one === "string" && one !== "");
  const restInk = typeof rest === "string" ? getUnknownInk(canvas, rest, row) : undefined;
  const layers = typeof images === "string" || !hasGround ? [] : images;
  if (
    fillAlpha === 0 &&
    !hasBorder &&
    restInk === undefined &&
    !row.backdrop &&
    !row.frame &&
    !content
  ) {
    return;
  }
  visitPixels(canvas, row, getVeil, (spot, across, down, veil) => {
    if (restInk !== undefined) {
      putInk(canvas, spot, restInk, veil);
      return;
    }
    const gaps = getGaps(row, { across, down });
    if (hole !== null && hole.some((loop) => getWinding(loop, across, down) > 0)) return;
    const isIn = (area: number, edges: readonly number[], radii: readonly number[]) =>
      contours === null
        ? isWithinInsets(gaps, edges, radii)
        : getWinding(contours[area], across, down) > 0;
    if (!isIn(0, [0, 0, 0, 0], row.radii)) return;
    if (isIn(own, insets, areaRadii) && isOnGround(row.ground, across, down)) {
      putInk(canvas, spot, fillInk, fillAlpha * veil);
      for (const layer of layers) paintLayer(canvas, row, layer, spot, across, down, veil);
    }
    if (typeof content === "object" && isIn(2, inner, innerRadii)) {
      paintLayer(canvas, row, content, spot, across, down, veil);
    }
    if (!hasBorder || isIn(1, row.borders, paddingRadii)) return;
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
    const style = row.styles[nearest];
    const thickness = row.borders[nearest];
    const [along, length] = nearest % 2 === 0 ? [across, row.size[0]] : [down, row.size[1]];
    if (!isInStroke(style, thickness, share * thickness, along, length)) return;
    const ink = inks[nearest];
    const isShaded = ink >= 0 && isInShade(style, nearest, share);
    putInk(canvas, spot, isShaded ? getShaded(ink) : ink, getAlpha(sides[nearest], row) * veil);
  });
};

const paintShape = (canvas: Canvas, row: ShapeRow, getVeil: GetVeil) => {
  const paint = row.paint;
  if (paint.kind === "unknown") {
    const ink = getUnknownInk(canvas, paint.what, row);
    visitPixels(canvas, row, getVeil, (spot) => putInk(canvas, spot, ink, 1));
    return;
  }
  visitPixels(canvas, row, getVeil, (spot, _across, _down, veil) => {
    const pointX = (spot % WIDTH) + canvas.sample.across;
    const pointY = Math.floor(spot / WIDTH) + canvas.sample.down;
    const shade = getPaintShade(paint, pointX, pointY);
    if (shade !== undefined) putInk(canvas, spot, shade.value, shade.alpha * row.alpha * veil);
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
  parseColor(row.fill, row.color).kind === "plain" && row.rest === "" && row.backdrop === null;

const isClear = (row: BoxRow) => {
  const fill = parseColor(row.fill, row.color);
  return isPlain(row) && fill.kind === "plain" && fill.alpha === 0;
};

export const paintSketch = (
  sketch: string,
  readPicture: ReadPicture,
  hasBoxLetters = false,
  sample = MIDDLE,
): Canvas => {
  const rows: Row[] = JSON.parse(sketch);
  const canvas: Canvas = {
    pixels: new Float64Array(WIDTH * HEIGHT).fill(WHITE),
    unknown: new Map(),
    sample,
  };
  const boxes = rows.filter((row) => row.kind !== "text" && row.kind !== "shape");
  const root = boxes.find((row) => row.kind === "root");
  const holder =
    root === undefined || !isClear(root) ? root : boxes.find((row) => row.kind === "body");
  if (holder !== undefined) {
    const fill = parseColor(holder.fill, holder.color);
    const ink = getInk(canvas, fill, holder);
    for (let spot = 0; spot < canvas.pixels.length; spot += 1) {
      putInk(canvas, spot, ink, getAlpha(fill, holder));
    }
    const images = getImages(holder, readPicture);
    for (const layer of typeof images === "string" ? [] : images) {
      const ground = layer.mooring === null ? (root ?? holder) : holder;
      for (let spot = 0; spot < canvas.pixels.length; spot += 1) {
        const across = (spot % WIDTH) + canvas.sample.across - ground.corner[0];
        const down = Math.floor(spot / WIDTH) + canvas.sample.down - ground.corner[1];
        paintLayer(canvas, ground, layer, spot, across, down, 1);
      }
    }
  }
  for (const row of rows.toSorted(compareKeys)) {
    const getVeil = createRowVeil(row, readPicture);
    if (row.cover !== "" || getVeil === undefined) {
      const ink = getUnknownInk(canvas, row.cover || "a mask", row);
      visitPixels(canvas, row, getFullVeil, (spot) => putInk(canvas, spot, ink, 1));
    } else if (row.kind === "text") paintText(canvas, row, hasBoxLetters, getVeil);
    else if (row.kind === "shape") paintShape(canvas, row, getVeil);
    else paintBox(canvas, row, row !== holder, readPicture, getVeil);
  }
  return canvas;
};

const getDifferences = (ink: number, other: number) =>
  ink >= FIRST_LETTER_INK || other >= FIRST_LETTER_INK
    ? [255, 255, 255]
    : [65_536, 256, 1].map(
        (unit) => (Math.floor(ink / unit) % 256) - (Math.floor(other / unit) % 256),
      );

const compareSamples = (
  test: string,
  reference: string,
  readPicture: ReadPicture,
  samples: readonly Sample[],
): Comparison => {
  const sums = new Map<number, number[]>();
  for (const sample of samples) {
    const painted = paintSketch(test, readPicture, false, sample);
    const wanted = paintSketch(reference, readPicture, false, sample);
    for (let spot = 0; spot < painted.pixels.length; spot += 1) {
      const ink = painted.pixels[spot];
      const other = wanted.pixels[spot];
      if (ink === other) continue;
      if (ink < 0 || other < 0) {
        const what = painted.unknown.get(ink) ?? wanted.unknown.get(other) ?? "";
        return { kind: "unknown", what };
      }
      const sum = sums.get(spot) ?? [0, 0, 0];
      sums.set(
        spot,
        getDifferences(ink, other).map((difference, channel) => sum[channel] + difference),
      );
    }
  }
  const spots = [...sums.keys()]
    .map((spot) => ({
      spot,
      difference: Math.round(Math.max(...(sums.get(spot) ?? []).map(Math.abs)) / samples.length),
    }))
    .filter((one) => one.difference > 0);
  if (spots.length === 0) return { kind: "same" };
  const first = spots.reduce((least, one) => Math.min(least, one.spot), WIDTH * HEIGHT);
  return {
    kind: "different",
    pixels: spots.length,
    difference: spots.reduce((most, one) => Math.max(most, one.difference), 0),
    pointX: first % WIDTH,
    pointY: Math.floor(first / WIDTH),
  };
};

export const compareSketches = (test: string, reference: string, readPicture: ReadPicture) =>
  compareSamples(test, reference, readPicture, [MIDDLE]);

/** Compares pages whose edges cover a part of a pixel, as browsers blend them. */
export const compareBlended = (test: string, reference: string, readPicture: ReadPicture) =>
  compareSamples(
    test,
    reference,
    readPicture,
    Array.from({ length: SAMPLES_ACROSS * SAMPLES_ACROSS }, (_value, index) => ({
      across: ((index % SAMPLES_ACROSS) + MIDDLE.across) / SAMPLES_ACROSS,
      down: (Math.floor(index / SAMPLES_ACROSS) + MIDDLE.down) / SAMPLES_ACROSS + ROW_SHIFT,
    })),
  );
