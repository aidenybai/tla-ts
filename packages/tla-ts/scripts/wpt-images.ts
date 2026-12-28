import { inflateSync } from "node:zlib";
import { createGradient, getLength, splitTop } from "./wpt-gradients";
import type { Area, Shade } from "./wpt-gradients";

export interface Picture {
  width: number;
  height: number;
  octets: Uint8Array;
}

interface Shape {
  isEvenOdd: boolean;
  /** Each edge is [top, bottom, x at its top, run, 1 or -1]. */
  edges: number[][];
  color: number[];
  alpha: number;
}

export interface Drawing {
  size: number[];
  pixels: number[];
  shapes: Shape[];
}

export interface Backdrop {
  images: string;
  /** How the model draws each image that is an SVG file, at the size of its tiles. */
  drawings: (Drawing | null)[];
  across: string;
  down: string;
  sizes: string;
  repeats: string;
  origins: string;
}

export interface Layer {
  origin: string;
  getShade: (area: Area, across: number, down: number) => Shade | undefined;
}

const PNG_SIGNATURE = "\x89PNG\r\n\x1a\n";
const PNG_CHANNELS = new Map([
  [0, 1],
  [2, 3],
  [3, 1],
  [4, 2],
  [6, 4],
]);

const getPaeth = (left: number, above: number, corner: number) => {
  const estimate = left + above - corner;
  const offLeft = Math.abs(estimate - left);
  const offAbove = Math.abs(estimate - above);
  const offCorner = Math.abs(estimate - corner);
  if (offLeft <= offAbove && offLeft <= offCorner) return left;
  return offAbove <= offCorner ? above : corner;
};

export const decodePng = (png: Buffer): Picture | undefined => {
  if (png.toString("latin1", 0, 8) !== PNG_SIGNATURE) return undefined;
  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);
  const depth = png[24];
  const kind = png[25];
  const channels = PNG_CHANNELS.get(kind);
  if (channels === undefined || png[28] !== 0) return undefined;
  const parts: Buffer[] = [];
  let palette: Buffer = Buffer.alloc(0);
  let clearness: Buffer | undefined;
  let offset = 8;
  while (offset + 8 < png.length) {
    const size = png.readUInt32BE(offset);
    const name = png.toString("latin1", offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + size);
    if (name === "IDAT") parts.push(data);
    if (name === "PLTE") palette = data;
    if (name === "tRNS") clearness = data;
    offset += size + 12;
  }
  const raw = inflateSync(Buffer.concat(parts));
  const step = Math.max(1, (channels * depth) >> 3);
  const stride = Math.ceil((width * channels * depth) / 8);
  const rows = new Uint8Array(stride * height);
  for (let row = 0; row < height; row += 1) {
    const filter = raw[row * (stride + 1)];
    for (let index = 0; index < stride; index += 1) {
      const spot = row * stride + index;
      const left = index >= step ? rows[spot - step] : 0;
      const above = row > 0 ? rows[spot - stride] : 0;
      const corner = index >= step && row > 0 ? rows[spot - stride - step] : 0;
      const guess = [0, left, above, (left + above) >> 1, getPaeth(left, above, corner)][filter];
      rows[spot] = raw[row * (stride + 1) + 1 + index] + guess;
    }
  }
  const most = 2 ** depth - 1;
  const getSample = (row: number, index: number) => {
    const bit = index * depth;
    const spot = row * stride + (bit >> 3);
    if (depth === 16) return rows[spot] * 256 + rows[spot + 1];
    return (rows[spot] >> (8 - depth - (bit % 8))) & most;
  };
  const octets = new Uint8Array(width * height * 4);
  for (let row = 0; row < height; row += 1) {
    for (let column = 0; column < width; column += 1) {
      const samples = Array.from({ length: channels }, (_value, index) =>
        getSample(row, column * channels + index),
      );
      const spot = (row * width + column) * 4;
      if (kind === 3) {
        octets.set(palette.subarray(samples[0] * 3, samples[0] * 3 + 3), spot);
        octets[spot + 3] = clearness?.[samples[0]] ?? 255;
        continue;
      }
      const isGray = channels < 3;
      const isClear =
        clearness !== undefined &&
        samples.every((sample, index) => sample === clearness.readUInt16BE(index * 2));
      const levels = samples.map((sample) => Math.round((sample / most) * 255));
      octets[spot] = levels[0];
      octets[spot + 1] = isGray ? levels[0] : levels[1];
      octets[spot + 2] = isGray ? levels[0] : levels[2];
      octets[spot + 3] = isClear ? 0 : channels % 2 === 0 ? levels[channels - 1] : 255;
    }
  }
  return { width, height, octets };
};

const getPictureShade = (picture: Picture, area: Area, across: number, down: number) => {
  const column = Math.min(picture.width - 1, Math.floor((across / area.width) * picture.width));
  const row = Math.min(picture.height - 1, Math.floor((down / area.height) * picture.height));
  const spot = (row * picture.width + column) * 4;
  const octets = picture.octets;
  return {
    value: octets[spot] * 65_536 + octets[spot + 1] * 256 + octets[spot + 2],
    alpha: octets[spot + 3] / 255,
  };
};

const isInShape = (shape: Shape, pointX: number, pointY: number) => {
  let winding = 0;
  for (const [top, bottom, start, run, way] of shape.edges) {
    if (pointY >= top && pointY < bottom && start + run * (pointY - top) <= pointX) winding += way;
  }
  return shape.isEvenOdd ? winding % 2 !== 0 : winding !== 0;
};

const getDrawingShade = (drawing: Drawing, across: number, down: number): Shade => {
  const pointX = (across * drawing.pixels[0]) / drawing.size[0];
  const pointY = (down * drawing.pixels[1]) / drawing.size[1];
  let mixed = [0, 0, 0];
  let alpha = 0;
  for (const shape of drawing.shapes) {
    if (!isInShape(shape, pointX, pointY)) continue;
    const top = (shape.color[3] / 255) * shape.alpha;
    const below = alpha * (1 - top);
    alpha = top + below;
    if (alpha === 0) continue;
    mixed = mixed.map((channel, index) => (shape.color[index] * top + channel * below) / alpha);
  }
  return {
    value: mixed.reduce((sum, channel) => sum * 256 + Math.round(channel), 0),
    alpha,
  };
};

const getTile = (size: string, area: Area, natural: Area | undefined): Area | undefined => {
  if (size === "contain" || size === "cover") {
    if (natural === undefined) return area;
    const shares = [area.width / natural.width, area.height / natural.height];
    const share = size === "contain" ? Math.min(...shares) : Math.max(...shares);
    return { width: natural.width * share, height: natural.height * share };
  }
  const words = splitTop(size, " ");
  const width = getLength(words[0], area.width);
  const height = getLength(words[1] ?? "auto", area.height);
  if (width === undefined && words[0] !== "auto") return undefined;
  if (height === undefined && (words[1] ?? "auto") !== "auto") return undefined;
  if (natural === undefined) return { width: width ?? area.width, height: height ?? area.height };
  const ratio = natural.width / natural.height;
  return {
    width: width ?? (height === undefined ? natural.width : height * ratio),
    height: height ?? (width === undefined ? natural.height : width / ratio),
  };
};

const getOffset = (position: string, room: number) => {
  const [side, distance] = splitTop(position, " ");
  if (distance === undefined) return getLength(side, room);
  const length = getLength(distance, room);
  if (length === undefined) return undefined;
  return side === "right" || side === "bottom" ? room - length : length;
};

const getOffsets = (positions: readonly string[], area: Area, tile: Area) => {
  const across = getOffset(positions[0], area.width - tile.width);
  const down = getOffset(positions[1] ?? "50%", area.height - tile.height);
  return across === undefined || down === undefined ? undefined : { across, down };
};

const getOwnUrl = (text: string) => /^url\("(.*)"\)$/.exec(text)?.[1];

const getTurned = (offset: number, size: number) => ((offset % size) + size) % size;

const getRounded = (repeat: string, room: number, size: number) =>
  repeat === "round" && size > 0 ? room / Math.max(1, Math.round(room / size)) : size;

const getRoundedTile = (repeats: readonly string[], size: string, area: Area, tile: Area) => {
  const width = getRounded(repeats[0], area.width, tile.width);
  const height = getRounded(repeats[1], area.height, tile.height);
  const words = splitTop(size, " ");
  const isWideFree = words[0] === "auto";
  const isTallFree =
    (words[1] ?? "auto") === "auto" && words[0] !== "cover" && words[0] !== "contain";
  if (repeats[0] === "round" && repeats[1] !== "round" && isTallFree) {
    return { width, height: (tile.height * width) / tile.width };
  }
  if (repeats[1] === "round" && repeats[0] !== "round" && isWideFree) {
    return { width: (tile.width * height) / tile.height, height };
  }
  return { width, height };
};

const getTilePlace = (
  repeat: string,
  room: number,
  size: number,
  offset: number,
  place: number,
) => {
  const count = Math.floor(room / size + 1e-6);
  const isSpaced = repeat === "space" && count > 1;
  const step = isSpaced ? size + (room - count * size) / (count - 1) : size;
  const isSingle = repeat === "no-repeat" || (repeat === "space" && !isSpaced);
  const inside = isSpaced ? getTurned(place, step) : place - offset;
  const turned = isSingle || isSpaced ? inside : getTurned(inside, size);
  return turned < 0 || turned >= size ? undefined : turned;
};

const getRepeats = (repeat: string) => {
  if (repeat === "repeat-x") return ["repeat", "no-repeat"];
  if (repeat === "repeat-y") return ["no-repeat", "repeat"];
  const words = splitTop(repeat, " ");
  return [words[0], words[1] ?? words[0]];
};

export const getDraw = (
  image: string,
  readPicture: (url: string) => Picture | undefined,
  drawing: Drawing | null,
) => {
  if (drawing !== null) {
    return (_area: Area, across: number, down: number) => getDrawingShade(drawing, across, down);
  }
  const url = getOwnUrl(image);
  const picture = url === undefined ? undefined : readPicture(url);
  if (picture === undefined) return createGradient(image);
  return (area: Area, across: number, down: number) => getPictureShade(picture, area, across, down);
};

export const getLayers = (
  backdrop: Backdrop,
  readPicture: (url: string) => Picture | undefined,
): Layer[] | undefined => {
  const [acrosses, downs, sizes, repeats, origins] = [
    backdrop.across,
    backdrop.down,
    backdrop.sizes,
    backdrop.repeats,
    backdrop.origins,
  ].map((text) => splitTop(text, ","));
  const layers: Layer[] = [];
  for (const [index, image] of splitTop(backdrop.images, ",").entries()) {
    if (image === "none") continue;
    const drawing = backdrop.drawings[index] ?? null;
    const url = getOwnUrl(image);
    const picture = url === undefined ? undefined : readPicture(url);
    const draw = getDraw(image, readPicture, drawing);
    const positions = [acrosses[index % acrosses.length], downs[index % downs.length]];
    const size = sizes[index % sizes.length];
    const ways = getRepeats(repeats[index % repeats.length]);
    if (draw === undefined) return undefined;
    const sample = { width: 100, height: 100 };
    if (getTile(size, sample, picture) === undefined) return undefined;
    if (getOffsets(positions, sample, sample) === undefined) return undefined;
    layers.unshift({
      origin: origins[index % origins.length],
      getShade: (area, across, down) => {
        const own =
          drawing === null
            ? getTile(size, area, picture)
            : { width: drawing.size[0], height: drawing.size[1] };
        if (own === undefined || own.width <= 0 || own.height <= 0) return undefined;
        const tile = getRoundedTile(ways, size, area, own);
        const offsets = getOffsets(positions, area, tile);
        if (offsets === undefined) return undefined;
        const inX = getTilePlace(ways[0], area.width, tile.width, offsets.across, across);
        const inY = getTilePlace(ways[1], area.height, tile.height, offsets.down, down);
        return inX === undefined || inY === undefined ? undefined : draw(tile, inX, inY);
      },
    });
  }
  return layers;
};

export const getDrawn = (drawing: Drawing, position: string): Layer | undefined => {
  const size = { width: drawing.size[0], height: drawing.size[1] };
  const positions = splitTop(position, " ");
  if (getOffsets(positions, size, size) === undefined) return undefined;
  return {
    origin: "content-box",
    getShade: (area, across, down) => {
      const offsets = getOffsets(positions, area, size);
      if (offsets === undefined) return undefined;
      const inX = across - offsets.across;
      const inY = down - offsets.down;
      return inX < 0 || inX >= size.width || inY < 0 || inY >= size.height
        ? undefined
        : getDrawingShade(drawing, inX, inY);
    },
  };
};

export const getContent = (picture: Picture, fit: string, position: string): Layer | undefined => {
  const positions = splitTop(position, " ");
  if (getOffsets(positions, picture, picture) === undefined) return undefined;
  const getSize = (area: Area): Area => {
    if (fit === "fill") return area;
    const small = getTile("contain", area, picture) ?? area;
    if (fit === "contain" || (fit === "scale-down" && small.width < picture.width)) return small;
    return fit === "cover" ? (getTile("cover", area, picture) ?? area) : picture;
  };
  return {
    origin: "content-box",
    getShade: (area, across, down) => {
      const size = getSize(area);
      const offsets = getOffsets(positions, area, size);
      if (offsets === undefined) return undefined;
      const inX = across - offsets.across;
      const inY = down - offsets.down;
      return inX < 0 || inX >= size.width || inY < 0 || inY >= size.height
        ? undefined
        : getPictureShade(picture, size, inX, inY);
    },
  };
};
