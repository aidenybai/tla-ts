import { getLength, splitTop } from "./wpt-gradients";
import type { Area } from "./wpt-gradients";
import { getDraw } from "./wpt-images";
import type { Layer } from "./wpt-images";
import type { Picture } from "./wpt-pictures";
import type { Drawing } from "./wpt-paints";

/** An image in place of a box's borders, over the box that "border-image-outset" makes. */
export interface Frame {
  image: string;
  drawing: Drawing | null;
  /** How large the image is before it's sliced. */
  size: number[];
  isNatural: boolean;
  borders: number[];
  widths: string;
  slices: string;
  repeats: string;
}

const getSides = (text: string) => {
  const words = splitTop(text, " ").filter((word) => word !== "fill");
  const right = words[1] ?? words[0];
  return [words[0], right, words[2] ?? words[0], words[3] ?? right];
};

const getSlices = (frame: Frame) =>
  getSides(frame.slices).map((word, side) => {
    const room = frame.size[side % 2 === 0 ? 1 : 0];
    return Math.min(room, getLength(word, room) ?? Number(word));
  });

const getWidths = (frame: Frame, area: Area, slices: readonly number[]) => {
  const widths = getSides(frame.widths).map((word, side) => {
    if (word === "auto") return frame.isNatural ? slices[side] : frame.borders[side];
    const factor = Number(word);
    if (!Number.isNaN(factor)) return factor * frame.borders[side];
    return getLength(word, side % 2 === 0 ? area.height : area.width) ?? 0;
  });
  const share = Math.min(
    1,
    area.height / (widths[0] + widths[2]),
    area.width / (widths[1] + widths[3]),
  );
  return widths.map((width) => width * share);
};

const getMiddlePlace = (repeat: string, place: number, room: number, size: number) => {
  if (repeat === "stretch") return place / room;
  if (repeat === "repeat") {
    const inside = place - (room - size) / 2;
    return (((inside % size) + size) % size) / size;
  }
  const count = room / size;
  if (repeat === "round") return ((place / room) * Math.max(1, Math.round(count))) % 1;
  const whole = Math.floor(count + 1e-6);
  const gap = (room - whole * size) / (whole + 1);
  const inside = (place - gap) % (size + gap);
  return whole === 0 || place < gap || inside >= size ? undefined : inside / size;
};

interface Axis {
  length: number;
  image: number;
  widths: [number, number];
  slices: [number, number];
}

const getPart = (axis: Axis, place: number) => {
  if (place < axis.widths[0]) return 0;
  return place < axis.length - axis.widths[1] ? 1 : 2;
};

const getImagePlace = (axis: Axis, part: number, place: number, repeat: string, scale: number) => {
  if (part !== 1 && axis.slices[part >> 1] <= 0) return undefined;
  if (part === 0) return (place / axis.widths[0]) * axis.slices[0];
  if (part === 2) {
    const inside = place - axis.length + axis.widths[1];
    return axis.image - axis.slices[1] + (inside / axis.widths[1]) * axis.slices[1];
  }
  const size = axis.image - axis.slices[0] - axis.slices[1];
  if (size <= 0) return undefined;
  const room = axis.length - axis.widths[0] - axis.widths[1];
  const share = getMiddlePlace(repeat, place - axis.widths[0], room, size * scale);
  return share === undefined ? undefined : axis.slices[0] + share * size;
};

const getScale = (part: number, widths: readonly number[], slices: readonly number[]) => {
  const scales = [widths[0] / slices[0], widths[1] / slices[1]];
  if (part !== 1) return scales[part >> 1];
  return scales.find((scale) => scale > 0 && Number.isFinite(scale)) ?? 1;
};

export const getFrameLayer = (
  frame: Frame,
  readPicture: (url: string) => Picture | undefined,
): Layer | undefined => {
  const draw = getDraw(frame.image, readPicture, frame.drawing);
  if (draw === undefined) return undefined;
  const slices = getSlices(frame);
  const hasFill = splitTop(frame.slices, " ").includes("fill");
  const [across, down = across] = splitTop(frame.repeats, " ");
  const image = { width: frame.size[0], height: frame.size[1] };
  return {
    origin: "border-box",
    mooring: null,
    getShade: (area, pointX, pointY) => {
      const widths = getWidths(frame, area, slices);
      const flat: Axis = {
        length: area.width,
        image: image.width,
        widths: [widths[3], widths[1]],
        slices: [slices[3], slices[1]],
      };
      const tall: Axis = {
        length: area.height,
        image: image.height,
        widths: [widths[0], widths[2]],
        slices: [slices[0], slices[2]],
      };
      const column = getPart(flat, pointX);
      const row = getPart(tall, pointY);
      if (column === 1 && row === 1 && !hasFill) return undefined;
      const scaleX = getScale(row, tall.widths, tall.slices);
      const scaleY = getScale(column, flat.widths, flat.slices);
      const placeX = getImagePlace(flat, column, pointX, across, scaleX);
      const placeY = getImagePlace(tall, row, pointY, down, scaleY);
      return placeX === undefined || placeY === undefined ? undefined : draw(image, placeX, placeY);
    },
  };
};
