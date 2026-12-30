import { splitTop } from "./wpt-gradients";
import type { Shade } from "./wpt-colors";
import { getLayers } from "./wpt-images";
import type { Backdrop, Layer } from "./wpt-images";
import type { Picture } from "./wpt-pictures";
import { getDrawingShade, isInEdges } from "./wpt-paints";
import type { Drawing, Edges } from "./wpt-paints";

/** The images that mask an element and all that's in it (CSS Masking 1 §7). */
export interface ImagesVeil {
  kind: "images";
  quad: number[];
  size: number[];
  borders: number[];
  paddings: number[];
  position: string;
  clips: string;
  modes: string;
  composites: string;
  backdrop: Backdrop;
}

interface DrawingVeil {
  kind: "drawing";
  region: Edges;
  isLuminous: boolean;
  drawing: Drawing;
}

export type Veil = ImagesVeil | DrawingVeil;

interface VeilLayer {
  layer: Layer | undefined;
  clip: string;
  isLuminous: boolean;
  composite: string;
}

const BOXES = new Map([
  ["fill-box", "content-box"],
  ["stroke-box", "border-box"],
  ["view-box", "border-box"],
]);

const getLight = (shade: Shade) => {
  const [red, green, blue] = [65_536, 256, 1].map((unit) => Math.floor(shade.value / unit) % 256);
  return (shade.alpha * (0.2126 * red + 0.7152 * green + 0.0722 * blue)) / 255;
};

const combine = (composite: string, top: number, below: number) => {
  if (composite === "subtract") return top * (1 - below);
  if (composite === "intersect") return top * below;
  if (composite === "exclude") return top * (1 - below) + below * (1 - top);
  return top + below * (1 - top);
};

const getVeilLayers = (
  veil: ImagesVeil,
  readPicture: (url: string) => Picture | undefined,
): VeilLayer[] | undefined => {
  const pick = (text: string, index: number) => {
    const items = splitTop(text, ",");
    return items[index % items.length];
  };
  const found: VeilLayer[] = [];
  for (const [index, images] of splitTop(veil.backdrop.images, ",").entries()) {
    const words = splitTop(pick(veil.position, index), " ");
    const half = Math.ceil(words.length / 2);
    const origin = pick(veil.backdrop.origins, index);
    const layers = getLayers(
      {
        images,
        drawings: [veil.backdrop.drawings[index] ?? null],
        moorings: [],
        across: words.slice(0, half).join(" "),
        down: words.slice(half).join(" "),
        sizes: pick(veil.backdrop.sizes, index),
        repeats: pick(veil.backdrop.repeats, index),
        origins: BOXES.get(origin) ?? origin,
      },
      readPicture,
    );
    if (layers === undefined) return undefined;
    const clip = pick(veil.clips, index);
    found.unshift({
      layer: layers[0],
      clip: BOXES.get(clip) ?? clip,
      isLuminous: pick(veil.modes, index) === "luminance",
      composite: pick(veil.composites, index),
    });
  }
  return found;
};

const getInsets = (veil: ImagesVeil, area: string) =>
  veil.borders.map((border, side) => {
    if (area === "border-box" || area === "no-clip") return 0;
    return area === "content-box" ? border + veil.paddings[side] : border;
  });

export const createVeil = (
  veil: ImagesVeil,
  readPicture: (url: string) => Picture | undefined,
): ((across: number, down: number) => number) | undefined => {
  const layers = getVeilLayers(veil, readPicture);
  if (layers === undefined) return undefined;
  const getOwnAlpha = (own: VeilLayer, across: number, down: number) => {
    if (own.layer === undefined) return 0;
    const cut = getInsets(veil, own.clip);
    const [width, height] = veil.size;
    const isInside =
      across >= cut[3] && across < width - cut[1] && down >= cut[0] && down < height - cut[2];
    if (!isInside && own.clip !== "no-clip") return 0;
    const insets = getInsets(veil, own.layer.origin);
    const area = {
      width: width - insets[1] - insets[3],
      height: height - insets[0] - insets[2],
    };
    const shade = own.layer.getShade(area, across - insets[3], down - insets[0]);
    if (shade === undefined) return 0;
    return own.isLuminous ? getLight(shade) : shade.alpha;
  };
  return (across, down) => {
    let alpha = getOwnAlpha(layers[0], across, down);
    for (let index = 1; index < layers.length; index += 1) {
      alpha = combine(layers[index].composite, getOwnAlpha(layers[index], across, down), alpha);
    }
    return alpha;
  };
};

export const getDrawingAlpha = (veil: DrawingVeil, pointX: number, pointY: number) => {
  if (!isInEdges(veil.region, pointX, pointY)) return 0;
  const shade = getDrawingShade(veil.drawing, pointX, pointY);
  return veil.isLuminous ? getLight(shade) : shade.alpha;
};
