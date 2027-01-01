import {
  addLetterInk,
  addUnknownInk,
  blendInk,
  createLayer,
  getShapedInk,
  guardSpot,
  putInk,
} from "./wpt-canvas";
import type { Canvas, Sample } from "./wpt-canvas";
import { filterLayer, getReach, getRegions, readFilter } from "./wpt-filters";
import type { Reference } from "./wpt-filters";
import { getFrameLayer } from "./wpt-frames";
import type { Frame } from "./wpt-frames";
import { getContentLayer, getLayers, getPictureLayer, getSpan } from "./wpt-images";
import type { Backdrop, Content, ImageLayer, Layer } from "./wpt-images";
import type { ReadPicture } from "./wpt-turns";
import { getByteAlpha, getColorShade, readColor } from "./wpt-colors";
import { splitTop } from "./wpt-gradients";
import { getDrawingAlpha, getPaintShade } from "./wpt-paints";
import type { Paint } from "./wpt-paints";
import {
  EDGE,
  getBounds,
  getGaps,
  getPlacement,
  getPoint,
  getSpread,
  getWinding,
  growBounds,
  isInClip,
  isInCorners,
  isInMask,
  isInOutline,
  meetBounds,
} from "./wpt-regions";
import { isInLetter, placeLetter } from "./wpt-glyphs";
import type { LetterOutline, PlacedLetter } from "./wpt-glyphs";
import type { Clip, Mask, Outline, Placed } from "./wpt-regions";
import { toLinear } from "./wpt-rasters";
import { MOST_MOVED, runDrawing } from "./wpt-sieves";
import { createVeil, joinAlphas } from "./wpt-veils";
import type { Veil } from "./wpt-veils";

interface Group {
  id: string;
  alpha: number;
  blend: string;
  filter: string;
  /** What each url() of the filter refers to, or nothing where that isn't known. */
  references: (Reference | null)[];
  backdrop: string;
  backdropReferences: (Reference | null)[];
  /** Whether what's in it can't filter what's behind it (Filter Effects 2 §3). */
  isRoot: boolean;
  /** Where the element's own axes go in the viewport. */
  axes: number[];
  clips: Clip[];
  masks: Mask[];
  veils: Veil[];
  box: Clip | null;
}

interface SketchRow extends Placed {
  key: number[];
  groups: Group[];
  clips: Clip[];
  masks: Mask[];
  veils: Veil[];
  alpha: number;
  cover: string;
  color: string;
  /** The names of the boxes whose background shows in this text or its decoration. */
  cutters?: string[];
}

interface TextRow extends SketchRow {
  kind: "text";
  letters: string;
  /** How wide each letter is in its font, or nothing where all are equally wide. */
  advances: number[];
  font: string;
  /** The space after each letter that has some, or nothing where none has. */
  spacing?: number;
  /** The space that justification leaves after the text, which is less than nothing for one before it. */
  blank?: number;
  /** The colors that each letter of a color font shows in, other than the text's own. */
  tones?: readonly (readonly string[])[];
  /** What each letter of a font from a file looks like, or null where it has no ink. */
  outlines?: readonly (LetterOutline | null)[];
  /** How often as tall as wide each letter is, where it is not both alike. */
  stretch?: number;
  /** How far the baseline is from the edge over the text. */
  rise: number;
  /** How far the middle of letters that stand upright in a vertical line is from there. */
  middle?: number;
  isAhem: boolean;
  isTall: boolean;
}

interface BoxRow extends SketchRow {
  kind: "root" | "body" | "box";
  corner: readonly number[];
  fill: string;
  /** What each layer of the background is clipped to. */
  area: string;
  /** Its name, where text cuts its background. */
  name?: string;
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
  /** How far a wavy line has come before the box. */
  phase?: number;
  backdrop: Backdrop | null;
  frame: Frame | null;
  content: Content | null;
  /** Whether the content shows in the whole row, where its box doesn't clip it. */
  isOpen?: boolean;
  /** What a frame shows. */
  page?: FramePage;
  /** The picture of an element that a view transition shows. */
  shot?: Shot;
  /** The color under a root whose page isn't on a transparent canvas, or nothing. */
  surface?: string;
  rest: string;
}

interface ShapeRow extends SketchRow {
  kind: "shape";
  outline: Outline;
  paint: Paint;
}

type Row = TextRow | BoxRow | ShapeRow;

interface FramePage {
  isGuarded: boolean;
  size: number[];
  scale: number;
  position: string;
  view: number[];
  rows: Row[];
}

interface Shot {
  size: number[];
  fit: string;
  position: string;
  view: number[];
  /** Whether nothing shows outside of the content box. */
  isClipped: boolean;
  /** Whether it's of a whole page, which has no ink outside of its size. */
  isWhole: boolean;
  /** Where the element is in the rows, less than a pixel from their origin. */
  corner: number[];
  rows: Row[];
}

type Color = { kind: "plain"; value: number; alpha: number } | { kind: "unknown"; what: string };

export type Comparison =
  | { kind: "same" }
  | { kind: "different"; pixels: number; difference: number; pointX: number; pointY: number }
  | { kind: "unknown"; what: string };

export const WIDTH = 800;
export const HEIGHT = 600;
const WHITE = 0xffffff;

const MIDDLE: Sample = { across: 0.499, down: 0.499 };

const SAMPLES_ACROSS = 4;

const ROW_SHIFT = 0.003;

const parseColor = (given: string, current = ""): Color => {
  const text = given === "currentcolor" ? current : given;
  if (text === "") return { kind: "plain", value: 0, alpha: 0 };
  const color = readColor(text);
  return color === undefined
    ? { kind: "unknown", what: text }
    : { kind: "plain", ...getColorShade(color) };
};

const getUnknownInk = (canvas: Canvas, what: string, row: Placed) =>
  addUnknownInk(canvas, what, row.quad.join(" "));

type GetVeil = (pointX: number, pointY: number) => number;

const createOwnVeil = (
  canvas: Canvas,
  veil: Veil,
  readPicture: ReadPicture,
): GetVeil | undefined => {
  if (veil.kind === "drawing") {
    const drawing = runDrawing(veil.drawing, canvas, readPicture);
    if (drawing === undefined) return undefined;
    const drawn = { ...veil, drawing };
    return (pointX, pointY) => getDrawingAlpha(drawn, pointX, pointY, readPicture);
  }
  if (veil.kind !== "images") {
    const parts = veil.veils.map((part) => createOwnVeil(canvas, part, readPicture));
    const known = parts.filter((part) => part !== undefined);
    if (known.length < parts.length) return undefined;
    return (pointX, pointY) =>
      joinAlphas(
        veil,
        known.map((getOwn) => getOwn(pointX, pointY)),
      );
  }
  const getOwn = createVeil(veil, readPicture);
  if (getOwn === undefined) return undefined;
  return (pointX, pointY) => {
    const spread = getSpread(veil, pointX, pointY);
    return spread === undefined
      ? 0
      : getOwn(spread.across * veil.size[0], spread.down * veil.size[1]);
  };
};

const createGetVeil = (
  canvas: Canvas,
  given: readonly Veil[],
  readPicture: ReadPicture,
): GetVeil | undefined => {
  const veils = given.map((veil) => createOwnVeil(canvas, veil, readPicture));
  const known = veils.filter((veil) => veil !== undefined);
  if (known.length < veils.length) return undefined;
  return (pointX, pointY) => known.reduce((product, getOwn) => product * getOwn(pointX, pointY), 1);
};

const visitPixels = (
  canvas: Canvas,
  row: Row,
  getVeil: GetVeil,
  onPixel: (spot: number, across: number, down: number, veil: number) => void,
) => {
  const cornersAcross = row.quad.filter((_value, index) => index % 2 === 0);
  const cornersDown = row.quad.filter((_value, index) => index % 2 === 1);
  const firstX = Math.max(canvas.left, Math.floor(Math.min(...cornersAcross)));
  const lastX = Math.min(canvas.left + canvas.width - 1, Math.ceil(Math.max(...cornersAcross)));
  const firstY = Math.max(canvas.top, Math.floor(Math.min(...cornersDown)));
  const lastY = Math.min(canvas.top + canvas.height - 1, Math.ceil(Math.max(...cornersDown)));
  for (let pixelY = firstY; pixelY <= lastY; pixelY += 1) {
    for (let pixelX = firstX; pixelX <= lastX; pixelX += 1) {
      const pointX = pixelX + canvas.sample.across;
      const pointY = pixelY + canvas.sample.down;
      const place = getPlacement(row, pointX, pointY);
      if (place === undefined) continue;
      if (!row.clips.every((clip) => isInClip(clip, pointX, pointY))) continue;
      if (!row.masks.every((mask) => isInMask(mask, pointX, pointY))) continue;
      if (row.kind === "shape" && !isInOutline(row.outline, pointX, pointY)) continue;
      const spot = (pixelY - canvas.top) * canvas.width + pixelX - canvas.left;
      onPixel(spot, place.across, place.down, getVeil(pointX, pointY));
    }
  }
};

const getFullVeil = () => 1;

const getInk = (canvas: Canvas, color: Color, row: Row) =>
  color.kind === "plain" ? color.value : getUnknownInk(canvas, color.what, row);

const getAlpha = (color: Color, row: Row) =>
  getByteAlpha((color.kind === "plain" ? color.alpha : 1) * row.alpha);

const NO_INK_RE = /[\p{Zs}\u200b\u00ad\n\t\r]/u;

const HIDDEN_RE = /[\u00ad\u200b-\u200f\u202a-\u202e\u2060-\u206f\u061c\u180e\ufeff\ufff0-\ufff8]/;

const CURSIVE_RE =
  /(?=\p{L})[\p{Script=Arabic}\p{Script=Hanifi_Rohingya}\p{Script=Mandaic}\p{Script=Mongolian}\p{Script=Nko}\p{Script=Phags_Pa}\p{Script=Syriac}]/u;

const SPACING_MARK_RE = /^\p{Mc}/u;

const GLYPHS_RE = /[^\p{Mn}\p{Me}][\p{Mn}\p{Me}]*|[\p{Mn}\p{Me}]+/gsu;

const AHEM_RE =
  /[ -&(-~\u00a0-\u00ff\u0131\u0152\u0153\u0178\u0192\u02c6\u02c7\u02c9\u02d8-\u02dd\u0394\u03a5\u03a7\u03a9\u03bc\u03c0\u2002-\u2006\u2009-\u200d\u2010\u2011\u2013\u2014\u2018-\u201a\u201c-\u201e\u2020-\u2022\u2026\u2030\u2039\u203a\u2044\u2122\u2126\u2202\u2206\u220f\u2211\u2212\u2219\u221a\u221e\u222b\u2248\u2260\u2264\u2265\u22f2\u25ca\u3000\u3007\u4e00\u4e03\u4e09\u4e5d\u4e8c\u4e94\u516b\u516d\u5341\u56d7\u56db\u571f\u6728\u6a2a\u6c34\u706b\u7eb5\u91d1\uf000-\uf002]/;

const STANDING_RE = /^[0-9A-IK-PR-Za-fhik-or-xz\u2022]$/;

const BULLET_RE = /[\u2022\u25e6\u25aa\u25b8\u25be]/;

const LEAST_LENGTH = 1 / 32;

const getLengthened = (row: TextRow, added: number): TextRow => {
  if (added < LEAST_LENGTH) return row;
  const [width, height] = row.size;
  const grown = row.isTall ? [width, height + added] : [width + added, height];
  const share = added / (row.isTall ? height : width);
  const moved = row.isTall ? [4, 6] : [2, 4];
  const quad = row.quad.map((place, index) => {
    const corner = index - (index % 2);
    if (!moved.includes(corner)) return place;
    const near = row.quad[(row.isTall ? 6 - corner : corner === 2 ? 0 : 6) + (index % 2)];
    return place + (place - near) * share;
  });
  return { ...row, quad, size: grown };
};

const getWidened = (row: TextRow): TextRow => {
  const [width, height] = row.size;
  const partners = row.isTall ? [6, 4, 2, 0] : [2, 0, 6, 4];
  return {
    ...row,
    size: row.isTall ? [width, height * 3] : [width * 3, height],
    quad: row.quad.map(
      (place, index) => place * 2 - row.quad[partners[Math.floor(index / 2)] + (index % 2)],
    ),
  };
};

const getTallness = (row: TextRow) => Number.parseFloat(row.font) * (row.stretch ?? 1);

const getLetterRow = (row: TextRow): TextRow => {
  const emSize = getTallness(row);
  const height = row.isTall ? row.size[0] : row.size[1];
  const start = Math.round(row.rise - emSize * 0.8);
  const end = Math.round(row.rise + emSize * 0.2);
  const quad = row.quad.map((place, index) => {
    const axis = index % 2;
    const corner = (index - axis) / 2;
    const isOver = row.isTall ? corner === 1 || corner === 2 : corner < 2;
    const other = row.quad[(row.isTall ? [1, 0, 3, 2][corner] : 3 - corner) * 2 + axis];
    const share = (isOver ? start : height - end) / height;
    return place + (other - place) * share;
  });
  return {
    ...row,
    quad,
    size: row.isTall ? [end - start, row.size[1]] : [row.size[0], end - start],
  };
};

const getRowAlongLine = (row: TextRow): TextRow =>
  row.isTall
    ? {
        ...row,
        quad: [...row.quad.slice(2), ...row.quad.slice(0, 2)],
        size: [...row.size].reverse(),
      }
    : row;

const LEAST_SIZE = 1 / 1024;

const paintLetters = (
  canvas: Canvas,
  row: TextRow,
  letters: readonly PlacedLetter[],
  getVeil: GetVeil,
) => {
  const [width, height] = row.size;
  if (letters.length === 0 || width < LEAST_SIZE || height < LEAST_SIZE) return;
  const left = Math.min(...letters.map((letter) => letter.left));
  const top = Math.min(...letters.map((letter) => letter.top));
  const right = Math.max(...letters.map((letter) => letter.right));
  const bottom = Math.max(...letters.map((letter) => letter.bottom));
  const getCorner = (across: number, down: number) =>
    [0, 1].map(
      (axis) =>
        row.quad[axis] +
        ((row.quad[2 + axis] - row.quad[axis]) * across) / width +
        ((row.quad[6 + axis] - row.quad[axis]) * down) / height,
    );
  const inked = {
    ...row,
    quad: [
      ...getCorner(left, top),
      ...getCorner(right, top),
      ...getCorner(right, bottom),
      ...getCorner(left, bottom),
    ],
    size: [right - left, bottom - top],
  };
  const color = parseColor(row.color);
  const ink = getInk(canvas, color, row);
  const alpha = getAlpha(color, row);
  visitPixels(canvas, inked, getVeil, (spot, across, down, veil) => {
    if (letters.some((letter) => isInLetter(letter, left + across, top + down)))
      putInk(canvas, spot, ink, alpha * veil);
  });
};

interface Spot {
  cluster: number;
  offset: number;
  lift: number;
}

const getSpot = (
  spots: readonly Spot[],
  index: number,
  outline: LetterOutline | null,
  plain: Spot,
): Spot => {
  if (outline?.anchor === undefined) return plain;
  const [back, across, above] = outline.anchor;
  const base = spots[index - back];
  return {
    cluster: base.cluster,
    offset: base.offset + across * outline.scale[0],
    lift: base.lift + above * outline.scale[1],
  };
};

const mapPoint = (matrix: readonly number[], across: number, down: number) => [
  matrix[0] * across + matrix[2] * down + matrix[4],
  matrix[1] * across + matrix[3] * down + matrix[5],
];

const paintText = (canvas: Canvas, given: TextRow, hasBoxLetters: boolean, getVeil: GetVeil) => {
  const isOutlined = given.outlines !== undefined && !given.outlines.includes(null);
  const row = hasBoxLetters && !isOutlined && !given.isAhem ? given : getLetterRow(given);
  const isShown = (letter: string) => !HIDDEN_RE.test(letter);
  const isSquare = (letter: string) => row.isAhem && AHEM_RE.test(letter);
  const glyphs = row.letters.match(GLYPHS_RE) ?? [];
  const letters = glyphs.filter(isShown);
  if (letters.length === 0) return;
  const color = parseColor(row.color);
  const alpha = getAlpha(color, row);
  const length = row.isTall ? row.size[1] : row.size[0];
  let point = 0;
  const spots: Spot[] = [];
  const outlined: { spot: Spot; outline: LetterOutline }[] = [];
  const widths: number[] = [];
  const tones: string[] = [];
  for (const glyph of glyphs) {
    const count = [...glyph].length;
    const advances = row.advances.slice(point, point + count);
    if (isShown(glyph)) {
      for (let index = 0; index < count; index += 1) {
        const outline = row.outlines?.[point + index] ?? null;
        const offset = advances.slice(0, index).reduce((sum, advance) => sum + advance, 0);
        const spot = getSpot(spots, point + index, outline, {
          cluster: widths.length,
          offset,
          lift: 0,
        });
        spots[point + index] = spot;
        if (outline !== null) outlined.push({ spot, outline });
      }
      widths.push(
        row.advances.length === 0 ? 1 : advances.reduce((sum, advance) => sum + advance, 0),
      );
      tones.push(
        (row.tones ?? [])
          .slice(point, point + count)
          .flat()
          .map((tone) => JSON.stringify(parseColor(tone)))
          .join(""),
      );
    }
    point += count;
  }
  const gaps = letters.map((letter, index) =>
    CURSIVE_RE.test(letter) || SPACING_MARK_RE.test(letters[index + 1] ?? "")
      ? 0
      : (row.spacing ?? 0),
  );
  const blank = row.blank ?? 0;
  const begin = Math.max(0, -blank);
  const limit = length - Math.max(0, blank);
  const spare = limit - begin - [...widths, ...gaps].reduce((sum, width) => sum + width, 0);
  const starts = [begin];
  for (const [index, width] of widths.entries())
    starts.push(starts[index] + width + gaps[index] + spare / letters.length);
  if (row.outlines !== undefined && (isOutlined || !hasBoxLetters)) {
    const placed = outlined.map((one) =>
      placeLetter(
        one.outline,
        starts[one.spot.cluster] + one.spot.offset,
        given.rise - one.spot.lift,
        given.middle ?? 0,
      ),
    );
    paintLetters(
      canvas,
      getRowAlongLine(given),
      placed.filter((letter) => letter.loops.length > 0),
      getVeil,
    );
    return;
  }
  const getCorner = (along: number, side: number) => {
    const [start, end] = row.isTall ? [side, 3 - side] : [side * 3, side === 0 ? 1 : 2];
    const [across, down] = [0, 1].map((axis) => {
      const near = row.quad[start * 2 + axis];
      return near + ((row.quad[end * 2 + axis] - near) * along) / length;
    });
    return mapPoint(canvas.matrix, across, down).map(Math.round).join(" ");
  };
  const emSize = Number.parseFloat(row.font);
  const rising = getTallness(row) * 0.8;
  if (hasBoxLetters && BULLET_RE.test(row.letters)) {
    const ink = getUnknownInk(canvas, "a list's bullet", row);
    // https://drafts.csswg.org/css-counter-styles-3/#simple-symbolic
    visitPixels(canvas, getWidened(row), getVeil, (spot, _across, _down, veil) =>
      putInk(canvas, spot, ink, veil),
    );
    return;
  }
  const getShape = (letter: string, index: number) =>
    `${letter.normalize("NFC")} ${row.font}${tones[index]} ${getCorner(starts[index], 0)} ${getCorner(starts[index], 1)}`;
  const inks = letters.map((letter, index) => {
    if (isSquare(letter) || hasBoxLetters) return getInk(canvas, color, row);
    const shape = getShape(letter, index);
    return color.kind === "plain"
      ? addLetterInk(canvas, shape, color.value)
      : addLetterInk(canvas, `${shape} ${row.color}`, 0);
  });
  const past = isSquare(letters[letters.length - 1])
    ? Math.max(0, starts[letters.length - 1] + emSize - length)
    : 0;
  visitPixels(canvas, getLengthened(row, past), getVeil, (spot, across, down, veil) => {
    const along = row.isTall ? down : across;
    const from = row.isTall ? row.size[0] - across : down;
    if (blank !== 0 && (along < begin || along + EDGE >= limit)) return;
    let index = 0;
    while (index < letters.length - 1 && along + EDGE >= starts[index + 1]) index += 1;
    const isReaching = () =>
      index > 0 && isSquare(letters[index - 1]) && along - starts[index - 1] < emSize;
    while (NO_INK_RE.test(letters[index]) && isReaching()) index -= 1;
    const letter = letters[index];
    if (NO_INK_RE.test(letter)) return;
    if (gaps[index] > 0 && along + EDGE >= starts[index + 1] - gaps[index]) return;
    if (!hasBoxLetters && STANDING_RE.test(letter) && from >= rising && !isSquare(letter)) return;
    if (isSquare(letter)) {
      if (along - starts[index] >= emSize) return;
      if (letter === "p" && from < rising) return;
      if (letter === "\u00c9" && from >= rising) return;
    }
    putInk(canvas, spot, inks[index], alpha * veil);
  });
};

const getInsets = (row: BoxRow, area: string) => {
  if (area === "border-box") return [0, 0, 0, 0];
  return row.borders.map(
    (border, side) => border + (area === "content-box" ? row.paddings[side] : 0),
  );
};

const getImages = (row: BoxRow, readPicture: ReadPicture): ImageLayer[] | string => {
  if (row.frame !== null) {
    const layer = getFrameLayer(row.frame, readPicture);
    return layer === undefined
      ? `border-image-source:${row.frame.image}`
      : [{ ...layer, index: 0 }];
  }
  const layers =
    row.backdrop === null
      ? []
      : getLayers(
          {
            ...row.backdrop,
            images: row.backdrop.images.replaceAll("currentcolor", () => row.color),
          },
          readPicture,
        );
  if (layers === undefined) return `background-image:${row.backdrop?.images}`;
  return layers;
};

const getInnerMatrix = (
  canvas: Canvas,
  box: Placed,
  start: readonly number[],
  scale: readonly number[],
) => {
  const outer = canvas.matrix;
  const across = [2, 3].map(
    (place) => ((box.quad[place] - box.quad[place - 2]) / box.size[0]) * scale[0],
  );
  const down = [6, 7].map(
    (place) => ((box.quad[place] - box.quad[place - 6]) / box.size[1]) * scale[1],
  );
  const corner = [0, 1].map(
    (axis) => box.quad[axis] - across[axis] * start[0] - down[axis] * start[1],
  );
  return [
    ...[across, down].flatMap((side) => [
      outer[0] * side[0] + outer[2] * side[1],
      outer[1] * side[0] + outer[3] * side[1],
    ]),
    ...mapPoint(outer, corner[0], corner[1]),
  ];
};

const getPageLayer = (
  canvas: Canvas,
  row: BoxRow,
  page: FramePage,
  readPicture: ReadPicture,
  hasBoxLetters: boolean,
): Layer | undefined => {
  const [width, height] = page.size.map(Math.ceil);
  const insets = getInsets(row, "content-box");
  const inner = {
    ...createLayer(canvas, { left: 0, top: 0, width, height }),
    matrix: getInnerMatrix(
      canvas,
      row,
      [-insets[3] / page.scale, -insets[0] / page.scale],
      [page.scale, page.scale],
    ),
  };
  paintRows(inner, page.rows, readPicture, hasBoxLetters);
  const size = { width: page.size[0] * page.scale, height: page.size[1] * page.scale };
  return getContentLayer(size, "none", page.position, page.view, (_size, across, down) => {
    const spot = Math.floor(down / page.scale) * width + Math.floor(across / page.scale);
    const alpha = inner.alphas?.[spot] ?? 1;
    const isGuarded = page.isGuarded || inner.guards?.[spot] === 1;
    return alpha === 0 ? undefined : { value: inner.pixels[spot], alpha, isGuarded };
  });
};

const getPart = (box: Placed, corner: readonly number[], size: number[]): Placed => {
  const [width, height] = box.size;
  const right = corner[0] + size[0];
  const bottom = corner[1] + size[1];
  const quad = [
    [corner[0], corner[1]],
    [right, corner[1]],
    [right, bottom],
    [corner[0], bottom],
  ].flatMap((place) => {
    const across = place[0] / width;
    const down = place[1] / height;
    const shares = [
      (1 - across) * (1 - down),
      across * (1 - down),
      across * down,
      (1 - across) * down,
    ];
    return [0, 1].map((axis) =>
      shares.reduce((sum, share, index) => sum + share * box.quad[index * 2 + axis], 0),
    );
  });
  return { quad, size };
};

const getShotPlace = (row: BoxRow, shot: Shot) => {
  const insets = getInsets(row, "content-box");
  const area = {
    width: row.size[0] - insets[1] - insets[3],
    height: row.size[1] - insets[0] - insets[2],
  };
  const natural = { width: shot.size[0], height: shot.size[1] };
  const span = getSpan(area, natural, shot.fit, shot.position, shot.view);
  if (span === undefined) return undefined;
  const size = span.size;
  const isEmpty = [area, natural, size].some((one) => one.width <= 0 || one.height <= 0);
  if (isEmpty) return undefined;
  const scale = [size.width / natural.width, size.height / natural.height];
  const isHazy = shot.rows.some((one) => one.groups.some((group) => group.filter !== "none"));
  const [left, top] = shot.corner;
  const right = left + natural.width;
  const bottom = top + natural.height;
  const whole = [left, top, right, top, right, bottom, left, bottom];
  const bounds = shot.isWhole
    ? getBounds([whole], 0)
    : getBounds([whole, ...shot.rows.map((one) => one.quad)], isHazy ? MOST_HAZE : 0);
  const corner = [insets[3] + span.across, insets[0] + span.down];
  const part = shot.isClipped
    ? getPart(row, [insets[3], insets[0]], [area.width, area.height])
    : getPart(
        row,
        [corner[0] + (bounds.left - left) * scale[0], corner[1] + (bounds.top - top) * scale[1]],
        [bounds.width * scale[0], bounds.height * scale[1]],
      );
  return {
    bounds,
    scale,
    start: shot.isClipped
      ? [left - span.across / scale[0], top - span.down / scale[1]]
      : [bounds.left, bounds.top],
    row: { ...row, ...part },
  };
};

const MOST_PARTS = 4;

const paintShot = (
  canvas: Canvas,
  row: BoxRow,
  shot: Shot,
  readPicture: ReadPicture,
  getVeil: GetVeil,
  hasBoxLetters: boolean,
) => {
  const place = getShotPlace(row, shot);
  if (place === undefined) return;
  const spots: number[] = [];
  const points: number[] = [];
  const parts: number[] = [];
  const veils: number[] = [];
  const matrix = getInnerMatrix(canvas, place.row, place.start, place.scale);
  const [columns, lines] = [0, 2].map((side) => {
    const scale = Math.hypot(matrix[side], matrix[side + 1]);
    return Math.min(MOST_PARTS, Math.max(1, Math.ceil(scale - EDGE)));
  });
  let left = Number.POSITIVE_INFINITY;
  let top = Number.POSITIVE_INFINITY;
  let right = Number.NEGATIVE_INFINITY;
  let bottom = Number.NEGATIVE_INFINITY;
  visitPixels(canvas, place.row, getVeil, (spot, across, down, veil) => {
    const exactX = place.start[0] + across / place.scale[0];
    const exactY = place.start[1] + down / place.scale[1];
    const pointX = Math.floor(exactX);
    const pointY = Math.floor(exactY);
    left = Math.min(left, pointX);
    top = Math.min(top, pointY);
    right = Math.max(right, pointX + 1);
    bottom = Math.max(bottom, pointY + 1);
    spots.push(spot);
    points.push(pointX, pointY);
    parts.push(
      Math.floor((exactY - pointY) * lines) * columns + Math.floor((exactX - pointX) * columns),
    );
    veils.push(veil * row.alpha);
  });
  if (spots.length === 0) return;
  const bounds = meetBounds(place.bounds, { left, top, width: right - left, height: bottom - top });
  const layers = Array.from({ length: columns * lines }, (_value, part) => {
    const layer = {
      ...createLayer(canvas, bounds),
      matrix,
      sample: {
        across: columns === 1 ? canvas.sample.across : ((part % columns) + 0.5) / columns,
        down: lines === 1 ? canvas.sample.down : (Math.floor(part / columns) + 0.5) / lines,
      },
    };
    paintRows(layer, shot.rows, readPicture, hasBoxLetters);
    return layer;
  });
  for (const [index, spot] of spots.entries()) {
    const across = points[index * 2] - bounds.left;
    const down = points[index * 2 + 1] - bounds.top;
    if (across < 0 || across >= bounds.width || down < 0 || down >= bounds.height) continue;
    const own = down * bounds.width + across;
    const layer = layers[parts[index]];
    const alpha = layer.alphas?.[own] ?? 1;
    if (alpha > 0) putInk(canvas, spot, layer.pixels[own], alpha * veils[index]);
    if (layer.guards?.[own] === 1) guardSpot(canvas, spot);
  }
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
      blends: "normal",
    };
    return getLayers(backdrop, readPicture)?.[0] ?? `a picture: ${row.content.paint}`;
  }
  return (
    getPictureLayer(row.content, readPicture) ?? `a picture: ${row.content.source.slice(0, 80)}`
  );
};

const getLayerShade = (row: BoxRow, layer: Layer, across: number, down: number) => {
  const insets = getInsets(row, layer.origin);
  const [left, top, width, height] = layer.mooring ?? [
    insets[3],
    insets[0],
    row.size[0] - insets[1] - insets[3],
    row.size[1] - insets[0] - insets[2],
  ];
  return layer.getShade({ width, height }, across - left, down - top);
};

const AREAS = ["border-box", "padding-box", "content-box"];

const getAreas = (row: BoxRow) =>
  splitTop(row.area, ",").map((area) => {
    const words = splitTop(area, " ");
    const insets = getInsets(row, area);
    return {
      box: AREAS.indexOf(area),
      insets,
      radii: getInnerRadii(row.radii, insets),
      hasBorder: words.includes("border-area"),
      hasText: words.includes("text"),
    };
  });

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
  "wavy",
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
  phase: number,
) => {
  if (style === "double") {
    const line = Math.max(1, Math.round(thickness / 3));
    return depth < line || depth >= thickness - line;
  }
  if (style === "wavy") {
    const turns = (phase + along) / (2 * thickness);
    const middle = thickness / 2 + (Math.sin(turns * 2 * Math.PI) * thickness) / 3;
    return Math.abs(depth - middle) <= thickness / 6;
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

const getStroke = (row: BoxRow, gaps: readonly number[], across: number, down: number) => {
  let nearest = 0;
  let share = Number.POSITIVE_INFINITY;
  for (let side = 0; side < 4; side += 1) {
    const part =
      row.borders[side] === 0 ? Number.POSITIVE_INFINITY : (gaps[side] + EDGE) / row.borders[side];
    if (part < share) {
      nearest = side;
      share = part;
    }
  }
  const thickness = row.borders[nearest];
  const [along, length] = nearest % 2 === 0 ? [across, row.size[0]] : [down, row.size[1]];
  return isInStroke(
    row.styles[nearest],
    thickness,
    share * thickness,
    along,
    length,
    row.phase ?? 0,
  )
    ? { side: nearest, share }
    : undefined;
};

const isInShade = (style: string, side: number, share: number) => {
  const isTopOrLeft = side === 0 || side === 3;
  if (style === "inset") return isTopOrLeft;
  if (style === "outset") return !isTopOrLeft;
  if (style === "groove") return isTopOrLeft === share < 0.5;
  return isTopOrLeft === share >= 0.5;
};

const SHADED_STYLES = new Set(["inset", "outset", "groove", "ridge"]);
const MOST_DARK = 0.014_443_844;
const LEAST_LIGHT = 0.830_77;

const getDarker = (channels: readonly number[]) => {
  const most = Math.max(...channels);
  return channels.map((channel) => (most === 0 ? 0 : (channel * Math.max(0, most - 0.33)) / most));
};

const getLighter = (channels: readonly number[]) => {
  const most = Math.max(...channels);
  return channels.map((channel) =>
    most === 0 ? 84 / 255 : (channel * Math.min(1, most + 0.33)) / most,
  );
};

const getShadedChannels = (channels: readonly number[], isInDark: boolean) => {
  const [red, green, blue] = channels.map(toLinear);
  const luminance = 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  if (luminance <= MOST_DARK) {
    const lighter = getLighter(channels);
    return isInDark ? lighter : getLighter(lighter);
  }
  if (isInDark) return getDarker(channels);
  return luminance > LEAST_LIGHT ? channels : getLighter(channels);
};

// https://drafts.csswg.org/css-backgrounds-3/#border-style leaves the shades open, and these are Chromium's.
const getShaded = (color: number, isInDark: boolean) =>
  getShadedChannels(
    [65_536, 256, 1].map((unit) => (Math.floor(color / unit) % 256) / 255),
    isInDark,
  ).reduce((sum, channel) => sum * 256 + Math.round(channel * 255), 0);

const getBlends = (row: BoxRow) => splitTop(row.backdrop?.blends ?? "normal", ",");

const paintBox = (
  canvas: Canvas,
  row: BoxRow,
  hasGround: boolean,
  readPicture: ReadPicture,
  getVeil: GetVeil,
  page: Layer | undefined,
  letters: Canvas | undefined,
) => {
  const fill = parseColor(row.fill, row.color);
  const fillInk = getInk(canvas, fill, row);
  const fillAlpha = hasGround ? getAlpha(fill, row) : 0;
  const areas = getAreas(row);
  const lowest = splitTop(row.backdrop?.images ?? "none", ",").length - 1;
  const blends = getBlends(row);
  const apart = blends.some((blend) => blend !== "normal")
    ? createLayer(canvas, { left: 0, top: 0, width: 1, height: 1 })
    : undefined;
  const inner = getInsets(row, "content-box");
  const images = getImages(row, readPicture);
  const content = page ?? getOwnContent(row, readPicture);
  const innerRadii = getInnerRadii(row.radii, inner);
  const paddingRadii = getInnerRadii(row.radii, row.borders);
  const contours = row.contours;
  const hole = row.hole;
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
      if (row.rest.startsWith("embed:")) guardSpot(canvas, spot);
      return;
    }
    const gaps = getGaps(row, { across, down });
    if (hole !== null && hole.some((loop) => getWinding(loop, across, down) > 0)) return;
    const isIn = (area: number, edges: readonly number[], radii: readonly number[]) =>
      contours === null
        ? isWithinInsets(gaps, edges, radii)
        : getWinding(contours[area], across, down) > 0;
    if (!isIn(0, [0, 0, 0, 0], row.radii)) return;
    const stroke =
      hasBorder && !isIn(1, row.borders, paddingRadii)
        ? getStroke(row, gaps, across, down)
        : undefined;
    const putGroundInk = (index: number, ink: number, alpha: number) => {
      if (apart === undefined) putInk(canvas, spot, ink, alpha * veil);
      else blendInk(apart, 0, ink, alpha, blends[index % blends.length]);
    };
    const putGround = (index: number, ink: number, alpha: number) => {
      const area = areas[index % areas.length];
      const isWhole =
        area.box < 0
          ? area.hasBorder && stroke !== undefined
          : isIn(area.box, area.insets, area.radii);
      if (isWhole) putGroundInk(index, ink, alpha);
      if (isWhole || !area.hasText || letters === undefined) return;
      const place =
        (Math.floor(spot / canvas.width) + canvas.top - letters.top) * letters.width +
        (spot % canvas.width) +
        canvas.left -
        letters.left;
      const covered = letters.alphas?.[place] ?? 0;
      if (covered === 0) return;
      putGroundInk(index, getShapedInk(canvas, letters.pixels[place], ink), alpha * covered);
    };
    if (isOnGround(row.ground, across, down)) {
      putGround(lowest, fillInk, fillAlpha);
      for (const layer of layers) {
        const shade = getLayerShade(row, layer, across, down);
        if (shade !== undefined) putGround(layer.index, shade.value, shade.alpha * row.alpha);
      }
      if (apart?.alphas) {
        putInk(canvas, spot, apart.pixels[0], apart.alphas[0] * veil);
        apart.alphas[0] = 0;
      }
    }
    if (typeof content === "object" && (row.isOpen || isIn(2, inner, innerRadii))) {
      const shade = getLayerShade(row, content, across, down);
      if (shade !== undefined) putInk(canvas, spot, shade.value, shade.alpha * row.alpha * veil);
      if (shade?.isGuarded) guardSpot(canvas, spot);
    }
    if (stroke === undefined) return;
    const style = row.styles[stroke.side];
    const ink = inks[stroke.side];
    const isShaded = ink >= 0 && SHADED_STYLES.has(style);
    const shade = isShaded ? getShaded(ink, isInShade(style, stroke.side, stroke.share)) : ink;
    putInk(canvas, spot, shade, getAlpha(sides[stroke.side], row) * veil);
  });
};

const paintShape = (canvas: Canvas, row: ShapeRow, getVeil: GetVeil, readPicture: ReadPicture) => {
  const paint = row.paint;
  const share = paint.kind === "color" ? getByteAlpha(row.alpha) : row.alpha;
  if (paint.kind === "unknown") {
    const ink = getUnknownInk(canvas, paint.what, row);
    visitPixels(canvas, row, getVeil, (spot) => putInk(canvas, spot, ink, 1));
    return;
  }
  visitPixels(canvas, row, getVeil, (spot, _across, _down, veil) => {
    const [pointX, pointY] = getPoint(canvas, spot);
    const shade = getPaintShade(paint, pointX, pointY, readPicture);
    if (shade !== undefined) putInk(canvas, spot, shade.value, shade.alpha * share * veil);
  });
};

const BLACK = "rgb(0, 0, 0)";

const getBlack = (row: Row): Row => {
  const black = { color: BLACK, alpha: 1 };
  if (row.kind === "text" || row.kind === "shape") return { ...row, ...black };
  const isStroke = row.borders.some((border) => border > 0);
  return {
    ...row,
    ...black,
    fill: isStroke ? row.fill : BLACK,
    colors: row.colors.map(() => BLACK),
  };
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

interface Item {
  quad: number[];
  groups: Group[];
  paint: (canvas: Canvas) => void;
}

const isActing = (group: Group) =>
  group.blend !== "normal" ||
  group.backdrop !== "none" ||
  group.alpha !== 1 ||
  group.filter !== "none" ||
  group.clips.length + group.masks.length + group.veils.length > 0;

const readOwnFilter = (group: Group) => readFilter(group.filter, group.axes, group.references);

const readGlass = (group: Group) =>
  readFilter(group.backdrop, group.axes, group.backdropReferences);

const getGroupReach = (group: Group) => getReach(readOwnFilter(group) ?? []);

const paintUnknown = (layer: Canvas, alphas: Float64Array, what: string) => {
  for (let spot = 0; spot < layer.pixels.length; spot += 1) {
    if (alphas[spot] > 0) {
      layer.pixels[spot] = addUnknownInk(layer, what, `${layer.pixels[spot]}`);
    }
  }
};

const takeGuarded = (layer: Canvas, alphas: Float64Array) => {
  const taken: { spot: number; ink: number; alpha: number }[] = [];
  for (const [spot, guard] of layer.guards?.entries() ?? []) {
    if (guard === 0) continue;
    taken.push({ spot, ink: layer.pixels[spot], alpha: alphas[spot] });
    alphas[spot] = 0;
  }
  return taken;
};

const applyFilter = (
  layer: Canvas,
  what: string,
  steps: ReturnType<typeof readFilter>,
  readPicture: ReadPicture,
) => {
  if (layer.alphas === null || steps?.length === 0) return;
  const taken = what.includes("url(") ? takeGuarded(layer, layer.alphas) : [];
  if (steps === undefined) paintUnknown(layer, layer.alphas, what);
  else filterLayer(layer, layer.alphas, steps, readPicture);
  for (const one of taken) {
    putInk(layer, one.spot, one.ink, one.alpha);
    guardSpot(layer, one.spot);
  }
};

const MOST_HAZE = 100;

const getMirrored = (place: number, start: number, size: number) => {
  const offset = (((place - start) % (2 * size)) + 2 * size) % (2 * size);
  return start + (offset < size ? offset : 2 * size - 1 - offset);
};

const createGlass = (canvas: Canvas, group: Group, box: Clip, readPicture: ReadPicture) => {
  const glass = createLayer(canvas, canvas);
  const bounds = meetBounds(getBounds([box.quad], 0), canvas);
  if (bounds.width === 0 || bounds.height === 0) return glass;
  const steps = readGlass(group);
  const reach = getReach(steps ?? []);
  const behind = createLayer(canvas, growBounds(bounds, reach));
  for (let spot = 0; spot < behind.pixels.length; spot += 1) {
    const column = getMirrored(behind.left + (spot % behind.width), bounds.left, bounds.width);
    const row = getMirrored(
      behind.top + Math.floor(spot / behind.width),
      bounds.top,
      bounds.height,
    );
    const source = (row - canvas.top) * canvas.width + column - canvas.left;
    putInk(behind, spot, canvas.pixels[source], canvas.alphas?.[source] ?? 1);
    if (canvas.guards?.[source] === 1) guardSpot(behind, spot);
  }
  applyFilter(behind, `backdrop-filter:${group.backdrop}`, steps, readPicture);
  putLayer(glass, behind, (pointX, pointY) => (isInClip(box, pointX, pointY) ? 1 : 0), "normal");
  return glass;
};

const putLayer = (canvas: Canvas, layer: Canvas, getVeil: GetVeil, blend: string) => {
  for (let spot = 0; spot < layer.pixels.length; spot += 1) {
    const alpha = layer.alphas?.[spot] ?? 1;
    if (alpha === 0) continue;
    const column = layer.left + (spot % layer.width) - canvas.left;
    const row = layer.top + Math.floor(spot / layer.width) - canvas.top;
    if (column < 0 || row < 0 || column >= canvas.width || row >= canvas.height) continue;
    const [pointX, pointY] = getPoint(layer, spot);
    const veil = getVeil(pointX, pointY);
    blendInk(canvas, row * canvas.width + column, layer.pixels[spot], alpha * veil, blend);
    if (veil > 0 && layer.guards?.[spot] === 1) guardSpot(canvas, row * canvas.width + column);
  }
};

const paintGroup = (
  canvas: Canvas,
  group: Group,
  items: readonly Item[],
  depth: number,
  readPicture: ReadPicture,
) => {
  const isApart = items.some((item) =>
    item.groups
      .slice(depth + 1)
      .some((inner) => inner.blend !== "normal" || (group.isRoot && inner.backdrop !== "none")),
  );
  if (!isActing(group) && !isApart) {
    paintItems(canvas, items, depth + 1, readPicture);
    return;
  }
  const steps = readOwnFilter(group);
  const reach = getReach(steps ?? []);
  const regions = getRegions(steps ?? []).map((region) => [
    region[0],
    region[1],
    region[2],
    region[1],
    region[2],
    region[3],
    region[0],
    region[3],
  ]);
  const inner = Math.max(
    ...items.map((item) =>
      item.groups.slice(depth + 1).reduce((sum, one) => sum + getGroupReach(one), 0),
    ),
  );
  const bounds = getBounds([...items.map((item) => item.quad), ...regions], inner + reach);
  const layer = createLayer(
    canvas,
    meetBounds(bounds, growBounds(canvas, reach + (regions.length > 0 ? MOST_MOVED : 0))),
  );
  paintItems(layer, items, depth + 1, readPicture);
  const drawn =
    group.backdrop === "none" || group.box === null
      ? layer
      : createGlass(canvas, group, group.box, readPicture);
  if (drawn !== layer) putLayer(drawn, layer, getFullVeil, "normal");
  applyFilter(drawn, `filter:${group.filter}`, steps, readPicture);
  const getOwn = createGetVeil(canvas, group.veils, readPicture) ?? getFullVeil;
  const getVeil: GetVeil = (pointX, pointY) =>
    group.clips.every((clip) => isInClip(clip, pointX, pointY)) &&
    group.masks.every((mask) => isInMask(mask, pointX, pointY))
      ? group.alpha * getOwn(pointX, pointY)
      : 0;
  putLayer(canvas, drawn, getVeil, group.blend);
};

const paintItems = (
  canvas: Canvas,
  items: readonly Item[],
  depth: number,
  readPicture: ReadPicture,
) => {
  let index = 0;
  while (index < items.length) {
    const group = items[index].groups.at(depth);
    if (group === undefined) {
      items[index].paint(canvas);
      index += 1;
      continue;
    }
    const start = index;
    while (index < items.length && items[index].groups.at(depth)?.id === group.id) index += 1;
    paintGroup(canvas, group, items.slice(start, index), depth, readPicture);
  }
};

const paintGround = (
  canvas: Canvas,
  holder: BoxRow,
  root: BoxRow | undefined,
  readPicture: ReadPicture,
) => {
  const fill = parseColor(holder.fill, holder.color);
  const ink = getInk(canvas, fill, holder);
  const images = getImages(holder, readPicture);
  const blends = getBlends(holder);
  const isApart = blends.some((blend) => blend !== "normal");
  const sheet = isApart ? createLayer(canvas, canvas) : canvas;
  for (let spot = 0; spot < sheet.pixels.length; spot += 1) {
    putInk(sheet, spot, ink, getAlpha(fill, holder));
  }
  for (const layer of typeof images === "string" ? [] : images) {
    const ground = layer.mooring === null ? (root ?? holder) : holder;
    for (let spot = 0; spot < canvas.pixels.length; spot += 1) {
      const [pointX, pointY] = getPoint(canvas, spot);
      const [left, top] = ground.corner;
      const shade = getLayerShade(ground, layer, pointX - left, pointY - top);
      if (shade === undefined) continue;
      const blend = blends[layer.index % blends.length];
      blendInk(sheet, spot, shade.value, shade.alpha * ground.alpha, blend);
    }
  }
  if (isApart) putLayer(canvas, sheet, getFullVeil, "normal");
};

const paintRows = (
  page: Canvas,
  rows: readonly Row[],
  readPicture: ReadPicture,
  hasBoxLetters: boolean,
) => {
  const boxes = rows.filter((row) => row.kind !== "text" && row.kind !== "shape");
  const root = boxes.find((row) => row.kind === "root");
  const surface = parseColor(root?.surface ?? "");
  if (surface.kind === "plain" && surface.alpha > 0) {
    for (let spot = 0; spot < page.pixels.length; spot += 1) {
      putInk(page, spot, surface.value, surface.alpha);
    }
  }
  const holder =
    root === undefined || !isClear(root) ? root : boxes.find((row) => row.kind === "body");
  const createLetters = (canvas: Canvas, row: BoxRow, name: string) => {
    const letters = createLayer(canvas, meetBounds(getBounds([row.quad], 0), canvas));
    for (const one of rows) {
      if (one.cutters?.includes(name)) paintRow(letters, getBlack(one));
    }
    return letters;
  };
  const paintRow = (canvas: Canvas, row: Row) => {
    const getVeil = createGetVeil(canvas, row.veils, readPicture);
    if (row.cover !== "" || getVeil === undefined) {
      const ink = getUnknownInk(canvas, row.cover || "a mask", row);
      visitPixels(canvas, row, getFullVeil, (spot) => putInk(canvas, spot, ink, 1));
    } else if (row.kind === "text") paintText(canvas, row, hasBoxLetters, getVeil);
    else if (row.kind === "shape") paintShape(canvas, row, getVeil, readPicture);
    else {
      const layer = row.page && getPageLayer(canvas, row, row.page, readPicture, hasBoxLetters);
      paintBox(
        canvas,
        row,
        row !== holder,
        readPicture,
        getVeil,
        layer,
        row.name === undefined ? undefined : createLetters(canvas, row, row.name),
      );
      if (row.shot) paintShot(canvas, row, row.shot, readPicture, getVeil, hasBoxLetters);
    }
  };
  const width = page.width;
  const height = page.height;
  const grounds: Item[] =
    holder === undefined
      ? []
      : [
          {
            quad: [-width, -height, 2 * width, -height, 2 * width, 2 * height, -width, 2 * height],
            groups: root?.groups ?? [],
            paint: (canvas) => paintGround(canvas, holder, root, readPicture),
          },
        ];
  const getInkQuad = (row: Row) =>
    row.kind === "text" || row.kind === "shape" || row.shot === undefined
      ? row.quad
      : (getShotPlace(row, row.shot)?.row.quad ?? row.quad);
  const items = rows.toSorted(compareKeys).map((row) => ({
    quad: getInkQuad(row),
    groups: row.groups,
    paint: (canvas: Canvas) => paintRow(canvas, row),
  }));
  const isMixed = rows.some((row) => row.groups.some((group) => group.blend !== "normal"));
  const canvas = isMixed ? createLayer(page, page) : page;
  paintItems(canvas, [...grounds, ...items], 0, readPicture);
  if (isMixed) putLayer(page, canvas, getFullVeil, "normal");
};

const getOnCanvas = (row: Row): Row => {
  if (row.kind === "text" || row.kind === "shape" || !row.shot?.isWhole) return row;
  const rows = row.shot.rows.map((one) =>
    one.kind === "root" ? { ...one, surface: one.surface || "rgb(255, 255, 255)" } : one,
  );
  return { ...row, shot: { ...row.shot, rows } };
};

interface PaintOptions {
  hasBoxLetters?: boolean;
}

export const paintSketch = (
  sketch: string,
  readPicture: ReadPicture,
  options: PaintOptions = {},
  sample = MIDDLE,
): Canvas => {
  const page: Canvas = {
    left: 0,
    top: 0,
    width: WIDTH,
    height: HEIGHT,
    pixels: new Float64Array(WIDTH * HEIGHT).fill(WHITE),
    alphas: null,
    unknown: new Map(),
    letters: new Map(),
    sample,
    matrix: [1, 0, 0, 1, 0, 0],
    guards: /"isGuarded":true|"rest":"embed:/.test(sketch) ? new Uint8Array(WIDTH * HEIGHT) : null,
  };
  const rows: Row[] = JSON.parse(sketch);
  paintRows(page, rows.map(getOnCanvas), readPicture, options.hasBoxLetters === true);
  return page;
};

const getDifferences = (painted: Canvas, wanted: Canvas, spot: number) => {
  const inks = [painted, wanted].map((canvas) => {
    const ink = canvas.pixels[spot];
    return canvas.letters.get(ink) ?? { shape: "", color: ink };
  });
  if (inks[0].shape !== inks[1].shape) return [255, 255, 255];
  return [65_536, 256, 1].map(
    (unit) => (Math.floor(inks[0].color / unit) % 256) - (Math.floor(inks[1].color / unit) % 256),
  );
};

const compareSamples = (
  test: string,
  reference: string,
  readPicture: ReadPicture,
  samples: readonly Sample[],
): Comparison => {
  const sums = new Map<number, number[]>();
  for (const sample of samples) {
    const painted = paintSketch(test, readPicture, {}, sample);
    const wanted = paintSketch(reference, readPicture, {}, sample);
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
        getDifferences(painted, wanted, spot).map(
          (difference, channel) => sum[channel] + difference,
        ),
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
