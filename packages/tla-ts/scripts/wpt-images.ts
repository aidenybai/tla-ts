import { createGradient, getLength, splitTop } from "./wpt-gradients";
import type { Shade } from "./wpt-colors";
import type { Area } from "./wpt-gradients";
import { getDrawingShade } from "./wpt-paints";
import type { Drawing } from "./wpt-paints";
import type { Picture } from "./wpt-turns";

export type ReadPicture = (url: string) => Picture | undefined;

export interface Content {
  source: string;
  paint: string;
  fit: string;
  position: string;
  /** The part that stands for all of it, as left, top, width and height in shares of its size. */
  view: number[];
  drawing: Drawing | null;
}

export interface Backdrop {
  images: string;
  /** How the model draws each image that is an SVG file, at the size of its tiles. */
  drawings: (Drawing | null)[];
  /** The area of each image that is fixed to the viewport or to scrolled contents, as left, top, width and height. */
  moorings: (number[] | null)[];
  across: string;
  down: string;
  sizes: string;
  repeats: string;
  origins: string;
}

export interface Layer {
  origin: string;
  mooring: number[] | null;
  getShade: (area: Area, across: number, down: number) => Shade | undefined;
}

export interface ImageLayer extends Layer {
  /** Its place in the list of images, which is the reverse of the order they're painted in. */
  index: number;
}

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
): ImageLayer[] | undefined => {
  const [acrosses, downs, sizes, repeats, origins] = [
    backdrop.across,
    backdrop.down,
    backdrop.sizes,
    backdrop.repeats,
    backdrop.origins,
  ].map((text) => splitTop(text, ","));
  const layers: ImageLayer[] = [];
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
      index,
      origin: origins[index % origins.length],
      mooring: backdrop.moorings[index] ?? null,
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

const getFitted = (fit: string, area: Area, natural: Area): Area => {
  if (fit === "fill") return area;
  const small = getTile("contain", area, natural) ?? area;
  if (fit === "contain" || (fit === "scale-down" && small.width < natural.width)) return small;
  return fit === "cover" ? (getTile("cover", area, natural) ?? area) : natural;
};

/** Where all of some content is, when only the part of it that "object-view-box" gives is fitted. */
export const getSpan = (
  area: Area,
  natural: Area,
  fit: string,
  position: string,
  view: readonly number[],
) => {
  const left = view[0];
  const top = view[1];
  const width = view[2];
  const height = view[3];
  const part = { width: natural.width * width, height: natural.height * height };
  const shown = getFitted(fit, area, part);
  const offsets = getOffsets(splitTop(position, " "), area, shown);
  const size = { width: shown.width / width, height: shown.height / height };
  return (
    offsets && {
      size,
      across: offsets.across - left * size.width,
      down: offsets.down - top * size.height,
    }
  );
};

export const getContentLayer = (
  natural: Area,
  fit: string,
  position: string,
  view: readonly number[],
  getOwnShade: (size: Area, across: number, down: number) => Shade | undefined,
): Layer | undefined => {
  if (getSpan(natural, natural, fit, position, view) === undefined) return undefined;
  return {
    origin: "content-box",
    mooring: null,
    getShade: (area, across, down) => {
      const span = getSpan(area, natural, fit, position, view);
      if (span === undefined) return undefined;
      const inX = across - span.across;
      const inY = down - span.down;
      return inX < 0 || inX >= span.size.width || inY < 0 || inY >= span.size.height
        ? undefined
        : getOwnShade(span.size, inX, inY);
    },
  };
};

export const getPictureLayer = (content: Content, readPicture: ReadPicture) => {
  const drawing = content.drawing;
  if (drawing !== null) {
    const [width, height] = drawing.size;
    return getContentLayer(
      { width, height },
      "none",
      content.position,
      content.view,
      (_size, across, down) => getDrawingShade(drawing, across, down),
    );
  }
  const picture = readPicture(content.source);
  return (
    picture &&
    getContentLayer(picture, content.fit, content.position, content.view, (size, across, down) =>
      getPictureShade(picture, size, across, down),
    )
  );
};
