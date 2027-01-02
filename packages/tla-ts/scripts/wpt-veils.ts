import { splitTop } from "./wpt-gradients";
import { getLayers } from "./wpt-images";
import type { Backdrop, Layer } from "./wpt-images";
import type { ReadPicture } from "./wpt-turns";
import { getLight } from "./wpt-paints";
import type { DrawingVeil } from "./wpt-paints";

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
  cut?: number[];
  /** How far the nearest viewport of an SVG element lies inside of its box. */
  ports: number[] | null;
}

interface PiecesVeil {
  kind: "pieces";
  veils: Veil[];
}

interface LayersVeil {
  kind: "layers";
  composites: string[];
  veils: Veil[];
}

export type Veil = ImagesVeil | DrawingVeil | PiecesVeil | LayersVeil;

interface VeilLayer {
  layer: Layer | undefined;
  clip: string;
  isLuminous: boolean;
  composite: string;
}

const BOXES = new Map([
  ["fill-box", "content-box"],
  ["stroke-box", "border-box"],
]);

const combine = (composite: string, top: number, below: number) => {
  if (composite === "subtract") return top * (1 - below);
  if (composite === "intersect") return top * below;
  if (composite === "exclude") return top * (1 - below) + below * (1 - top);
  return top + below * (1 - top);
};

/** Joins the alphas of the parts of a mask, of which the first layer is on top. */
export const joinAlphas = (veil: PiecesVeil | LayersVeil, alphas: readonly number[]) =>
  veil.kind === "pieces"
    ? Math.max(...alphas)
    : alphas.reduceRight((below, top, index) => combine(veil.composites[index], top, below));

const getVeilLayers = (veil: ImagesVeil, readPicture: ReadPicture): VeilLayer[] | undefined => {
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
        blends: "normal",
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
    if (area === "view-box") return veil.ports?.[side] ?? 0;
    if (area === "border-box" || area === "no-clip") return 0;
    return area === "content-box" ? border + veil.paddings[side] : border;
  });

export const createVeil = (
  veil: ImagesVeil,
  readPicture: ReadPicture,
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
  const [left, top, right, bottom] = veil.cut ?? [-Infinity, -Infinity, Infinity, Infinity];
  return (across, down) => {
    if (across < left || across >= right || down < top || down >= bottom) return 0;
    let alpha = getOwnAlpha(layers[0], across, down);
    for (let index = 1; index < layers.length; index += 1) {
      alpha = combine(layers[index].composite, getOwnAlpha(layers[index], across, down), alpha);
    }
    return alpha;
  };
};
