import { inflateSync } from "node:zlib";

export interface Shade {
  value: number;
  alpha: number;
}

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

interface Area {
  width: number;
  height: number;
}

interface Stop {
  place: number;
  channels: number[];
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

const splitTop = (text: string, mark: string) => {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "(") depth += 1;
    if (text[index] === ")") depth -= 1;
    if (text[index] !== mark || depth > 0) continue;
    parts.push(text.slice(start, index).trim());
    start = index + 1;
  }
  return [...parts, text.slice(start).trim()].filter((part) => part !== "");
};

const getLength = (text: string, whole: number) => {
  const number = /^(-?[\d.]+(?:e-?\d+)?)(px|%)$/.exec(text);
  if (number === null) return undefined;
  return number[2] === "%" ? (Number(number[1]) / 100) * whole : Number(number[1]);
};

const getChannels = (text: string) => {
  if (text === "transparent") return [0, 0, 0, 0];
  const color = /^rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)$/.exec(text);
  return color === null
    ? undefined
    : [Number(color[1]), Number(color[2]), Number(color[3]), Number(color[4] ?? 1)];
};

const DIRECTIONS = new Map([
  ["to top", 0],
  ["to right", 90],
  ["to bottom", 180],
  ["to left", 270],
]);

const getStops = (parts: readonly string[], length: number): Stop[] | undefined => {
  const stops: { place: number | undefined; channels: number[] }[] = [];
  for (const part of parts) {
    const words = splitTop(part, " ");
    const channels = getChannels(words[0]);
    const places = words.slice(1).map((word) => getLength(word, length));
    if (channels === undefined || places.includes(undefined)) return undefined;
    for (const place of places.length === 0 ? [undefined] : places) stops.push({ place, channels });
  }
  if (stops.length < 2) return undefined;
  stops[0].place ??= 0;
  stops[stops.length - 1].place ??= length;
  const placed: Stop[] = [];
  for (const [index, stop] of stops.entries()) {
    const before = placed.at(-1)?.place ?? Number.NEGATIVE_INFINITY;
    const next = stops.findIndex((other, place) => place >= index && other.place !== undefined);
    const ahead = stops[next]?.place ?? length;
    const place = stop.place ?? before + (ahead - before) / (next - index + 1);
    placed.push({ place: Math.max(before, place), channels: stop.channels });
  }
  return placed;
};

const mixStops = (stops: readonly Stop[], place: number): Shade => {
  const next = stops.findIndex((stop) => stop.place > place);
  const right = next === -1 ? stops[stops.length - 1] : stops[next];
  const left = next === -1 ? right : stops[Math.max(0, next - 1)];
  const share =
    right.place === left.place ? 0 : Math.max(0, (place - left.place) / (right.place - left.place));
  const alpha = left.channels[3] * (1 - share) + right.channels[3] * share;
  const value = [0, 1, 2].reduce((sum, index) => {
    const mixed =
      left.channels[index] * left.channels[3] * (1 - share) +
      right.channels[index] * right.channels[3] * share;
    return sum * 256 + (alpha === 0 ? 0 : Math.round(mixed / alpha));
  }, 0);
  return { value, alpha };
};

const createGradient = (text: string) => {
  const gradient = /^(repeating-)?linear-gradient\((.*)\)$/.exec(text);
  if (gradient === null) return undefined;
  const parts = splitTop(gradient[2], ",");
  const angle = DIRECTIONS.get(parts[0]) ?? /^(-?[\d.]+)deg$/.exec(parts[0])?.[1];
  const turn = (Number(angle ?? 180) * Math.PI) / 180;
  const given = angle === undefined ? parts : parts.slice(1);
  if (getStops(given, 1) === undefined) return undefined;
  const wide = Math.sin(turn);
  const tall = -Math.cos(turn);
  let sized: Stop[] | undefined;
  let last = -1;
  return (area: Area, across: number, down: number) => {
    const length = Math.abs(area.width * wide) + Math.abs(area.height * tall);
    if (length !== last) sized = getStops(given, length);
    last = length;
    if (sized === undefined) return undefined;
    const place = (across - area.width / 2) * wide + (down - area.height / 2) * tall + length / 2;
    const start = sized[0].place;
    const period = sized[sized.length - 1].place - start;
    const isRepeated = gradient[1] !== undefined && period > 0;
    const turned = (((place - start) % period) + period) % period;
    return mixStops(sized, isRepeated ? start + turned : place);
  };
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

const getOffsets = (position: string, area: Area, tile: Area) => {
  const words = splitTop(position, " ");
  const across = getLength(words[0], area.width - tile.width);
  const down = getLength(words[1] ?? "50%", area.height - tile.height);
  return across === undefined || down === undefined ? undefined : { across, down };
};

const getOwnUrl = (text: string) => /^url\("(.*)"\)$/.exec(text)?.[1];

const getTurned = (offset: number, size: number) => ((offset % size) + size) % size;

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
    const url = getOwnUrl(image);
    const picture = url === undefined ? undefined : readPicture(url);
    const gradient = createGradient(image);
    const draw =
      picture === undefined
        ? gradient
        : (area: Area, across: number, down: number) =>
            getPictureShade(picture, area, across, down);
    const position = `${acrosses[index % acrosses.length]} ${downs[index % downs.length]}`;
    const size = sizes[index % sizes.length];
    const repeat = repeats[index % repeats.length];
    if (draw === undefined || /round|space/.test(repeat)) return undefined;
    const sample = { width: 100, height: 100 };
    if (getTile(size, sample, picture) === undefined) return undefined;
    if (getOffsets(position, sample, sample) === undefined) return undefined;
    const isAcross =
      repeat === "repeat" || repeat.startsWith("repeat-x") || repeat.startsWith("repeat ");
    const isDown =
      repeat === "repeat" || repeat.startsWith("repeat-y") || repeat.endsWith(" repeat");
    layers.unshift({
      origin: origins[index % origins.length],
      getShade: (area, across, down) => {
        const tile = getTile(size, area, picture);
        const offsets = tile && getOffsets(position, area, tile);
        if (tile === undefined || offsets === undefined) return undefined;
        if (tile.width <= 0 || tile.height <= 0) return undefined;
        const right = across - offsets.across;
        const below = down - offsets.down;
        const inX = isAcross ? getTurned(right, tile.width) : right;
        const inY = isDown ? getTurned(below, tile.height) : below;
        return inX < 0 || inX >= tile.width || inY < 0 || inY >= tile.height
          ? undefined
          : draw(tile, inX, inY);
      },
    });
  }
  return layers;
};

export const getDrawn = (drawing: Drawing, position: string): Layer | undefined => {
  const size = { width: drawing.size[0], height: drawing.size[1] };
  if (getOffsets(position, size, size) === undefined) return undefined;
  return {
    origin: "content-box",
    getShade: (area, across, down) => {
      const offsets = getOffsets(position, area, size);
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
  if (getOffsets(position, picture, picture) === undefined) return undefined;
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
      const offsets = getOffsets(position, area, size);
      if (offsets === undefined) return undefined;
      const inX = across - offsets.across;
      const inY = down - offsets.down;
      return inX < 0 || inX >= size.width || inY < 0 || inY >= size.height
        ? undefined
        : getPictureShade(picture, size, inX, inY);
    },
  };
};
