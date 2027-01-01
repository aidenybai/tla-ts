import { createRamp, getColorShade, readBlend, readColor } from "./wpt-colors";
import type { Blend, Shade, SpacedColor } from "./wpt-colors";

export interface Area {
  width: number;
  height: number;
}

interface Stop {
  place: number;
  /** Nothing for a hint, which moves the middle between its neighbors. */
  color: SpacedColor | undefined;
}

interface Segment {
  end: number;
  getShade: (place: number) => Shade;
}

interface Course {
  length: number;
  getPlace: (across: number, down: number) => number;
}

type GetCourse = (area: Area) => Course;

export const splitTop = (text: string, mark: string) => {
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

const NUMBER_RE = /^(-?[\d.]+(?:e-?\d+)?)(px|%|deg)?$/;

const ROUNDINGS = new Map([
  ["up", Math.ceil],
  ["down", Math.floor],
  ["to-zero", Math.trunc],
]);

const getSum = (text: string, whole: number): number | undefined => {
  const words = splitTop(text, " ");
  let sum = 0;
  let product = 0;
  for (let index = 0; index < words.length; index += 2) {
    const number = NUMBER_RE.exec(words[index]);
    const value =
      number?.[2] === undefined && number !== null
        ? Number(number[1])
        : getLength(words[index], whole);
    if (value === undefined) return undefined;
    const operator = index === 0 ? "+" : words[index - 1];
    if (operator === "*") product *= value;
    else if (operator === "/") product /= value;
    else {
      sum += product;
      product = operator === "-" ? -value : value;
    }
  }
  return sum + product;
};

export const getLength = (text: string, whole: number): number | undefined => {
  if (text === "0") return 0;
  const call = /^(calc|min|max|clamp|round)?\((.*)\)$/.exec(text);
  if (call !== null) {
    const parts = splitTop(call[2], ",");
    const way = call[1] === "round" ? ROUNDINGS.get(parts[0]) : undefined;
    const values = (way === undefined ? parts : parts.slice(1)).map((part) => getSum(part, whole));
    const known = values.filter((value) => value !== undefined);
    if (known.length < values.length) return undefined;
    if (call[1] === "round") {
      const step = known[1] ?? 1;
      return (way ?? Math.round)(known[0] / step) * step;
    }
    if (call[1] === "min") return Math.min(...known);
    if (call[1] === "max") return Math.max(...known);
    return call[1] === "clamp" ? Math.max(known[0], Math.min(known[1], known[2])) : known[0];
  }
  const number = NUMBER_RE.exec(text);
  if (number?.[2] === undefined) return undefined;
  return number[2] === "%" ? (Number(number[1]) / 100) * whole : Number(number[1]);
};

const getStops = (parts: readonly string[], length: number): Stop[] | undefined => {
  const stops: { place: number | undefined; color: SpacedColor | undefined }[] = [];
  for (const part of parts) {
    const words = splitTop(part, " ");
    const color = readColor(words[0]);
    const places = (color === undefined ? words : words.slice(1)).map((word) =>
      getLength(word, length),
    );
    if (places.includes(undefined)) return undefined;
    for (const place of places.length === 0 ? [undefined] : places) stops.push({ place, color });
  }
  if (stops.length === 0 || stops[0].color === undefined) return undefined;
  if (stops.length === 1) return [{ place: stops[0].place ?? 0, color: stops[0].color }];
  stops[0].place ??= 0;
  stops[stops.length - 1].place ??= length;
  const placed: Stop[] = [];
  for (const [index, stop] of stops.entries()) {
    const before = placed.at(-1)?.place ?? Number.NEGATIVE_INFINITY;
    const next = stops.findIndex((other, place) => place >= index && other.place !== undefined);
    const ahead = stops[next]?.place ?? length;
    const place = stop.place ?? before + (ahead - before) / (next - index + 1);
    placed.push({ place: Math.max(before, place), color: stop.color });
  }
  return placed;
};

const getSegments = (stops: readonly Stop[], blend: Blend): Segment[] => {
  const segments: Segment[] = [];
  let left: Stop | undefined;
  let hint: Stop | undefined;
  for (const stop of stops) {
    if (stop.color === undefined) {
      hint = stop;
      continue;
    }
    const shade = getColorShade(stop.color);
    if (left?.color === undefined) segments.push({ end: stop.place, getShade: () => shade });
    else {
      const start = left.place;
      const span = stop.place - start;
      const ramp = createRamp(blend, left.color, stop.color);
      const middle = hint === undefined ? 0.5 : (hint.place - start) / span;
      const bend = Math.log(0.5) / Math.log(middle);
      const getShare = (share: number) => {
        if (middle === 0.5) return share;
        return middle <= 0 || middle >= 1 ? Number(middle <= 0) : share ** bend;
      };
      segments.push({
        end: stop.place,
        getShade: (place) => ramp(getShare((place - start) / span)),
      });
    }
    left = stop;
    hint = undefined;
  }
  const last = left?.color;
  if (last === undefined) return segments;
  const shade = getColorShade(last);
  return [...segments, { end: Number.POSITIVE_INFINITY, getShade: () => shade }];
};

// https://drafts.csswg.org/css-images-3/#repeating-gradients
const getAverage = (colors: readonly SpacedColor[]): Shade => {
  const shades = colors.map(getColorShade);
  if (shades.length === 1) return shades[0];
  const shares = shades.map((_shade, index) =>
    index === 0 || index === shades.length - 1
      ? 0.5 / (shades.length - 1)
      : 1 / (shades.length - 1),
  );
  const alpha = shades.reduce((sum, shade, index) => sum + shade.alpha * shares[index], 0);
  const value = [65_536, 256, 1].reduce((sum, unit) => {
    const light = shades.reduce(
      (total, shade, index) =>
        total + (Math.floor(shade.value / unit) % 256) * shade.alpha * shares[index],
      0,
    );
    return sum + Math.round(alpha === 0 ? 0 : light / alpha) * unit;
  }, 0);
  return { value, alpha };
};

const getDirection = (text: string, area: Area) => {
  if (text.startsWith("from ")) {
    const wide = text.includes("left") ? area.width : -area.width;
    const tall = text.includes("top") ? area.height : -area.height;
    const reach = Math.hypot(wide, tall);
    return [wide / reach, tall / reach];
  }
  if (!text.startsWith("to ")) {
    const angle = /^(-?[\d.]+)deg$/.exec(text)?.[1];
    const turn = (Number(angle ?? 180) * Math.PI) / 180;
    return [Math.sin(turn), -Math.cos(turn)];
  }
  const across = text.includes("left") ? -1 : Number(text.includes("right"));
  const down = text.includes("top") ? -1 : Number(text.includes("bottom"));
  if (across === 0 || down === 0) return [across, down];
  const diagonal = Math.hypot(area.width, area.height);
  return [(across * area.height) / diagonal, (down * area.width) / diagonal];
};

// V8 gives 45 degrees a sine and a cosine that differ in their last digit.
const PLACES = 1e6;

const createLine =
  (text: string): GetCourse =>
  (area) => {
    const [wide, tall] = getDirection(text, area);
    const length = Math.abs(area.width * wide) + Math.abs(area.height * tall);
    return {
      length,
      getPlace: (across, down) => {
        const place = (across - area.width / 2) * wide + (down - area.height / 2) * tall;
        return Math.round((place + length / 2) * PLACES) / PLACES;
      },
    };
  };

const getCenter = (text: string, area: Area) => {
  const words = splitTop(/ ?\bat (.*)$/.exec(text)?.[1] ?? "50% 50%", " ");
  return [getLength(words[0], area.width), getLength(words[1] ?? "50%", area.height)];
};

const LEAST_RADIUS = 1e-6;

const getRadii = (text: string, area: Area, centerX: number, centerY: number) => {
  const words = splitTop(text.replace(/ ?\bat .*$/, ""), " ");
  const lengths = words.map((word) => getLength(word, 0)).filter((length) => length !== undefined);
  const isCircle = words.includes("circle") || lengths.length === 1;
  if (isCircle && lengths.length === 1) return [lengths[0], lengths[0]];
  if (lengths.length > 0 || /[\d.]%/.test(words.join(" "))) {
    const sizes = words.filter((word) => word !== "ellipse");
    return [getLength(sizes[0], area.width) ?? 0, getLength(sizes[1], area.height) ?? 0];
  }
  const isClosest = words.some((word) => word.startsWith("closest"));
  const pick = isClosest ? Math.min : Math.max;
  const sideX = pick(Math.abs(centerX), Math.abs(area.width - centerX));
  const sideY = pick(Math.abs(centerY), Math.abs(area.height - centerY));
  const isSide = words.some((word) => word.endsWith("side"));
  if (isCircle) {
    const radius = isSide ? pick(sideX, sideY) : Math.hypot(sideX, sideY);
    return [radius, radius];
  }
  return isSide ? [sideX, sideY] : [sideX * Math.SQRT2, sideY * Math.SQRT2];
};

const createCircle =
  (text: string): GetCourse =>
  (area) => {
    const [centerX = 0, centerY = 0] = getCenter(text, area);
    const radii = getRadii(text, area, centerX, centerY);
    const [radiusX, radiusY] = radii.map((radius) => Math.max(LEAST_RADIUS, radius));
    return {
      length: radiusX,
      getPlace: (across, down) =>
        Math.hypot((across - centerX) / radiusX, (down - centerY) / radiusY) * radiusX,
    };
  };

const createCone =
  (text: string): GetCourse =>
  (area) => {
    const [centerX = 0, centerY = 0] = getCenter(text, area);
    const from = Number(/^from (-?[\d.]+)deg/.exec(text)?.[1] ?? 0);
    return {
      length: 360,
      getPlace: (across, down) => {
        const angle = (Math.atan2(across - centerX, centerY - down) * 180) / Math.PI - from;
        return ((angle % 360) + 360) % 360;
      },
    };
  };

const LINE_RE = /^to |^from |^circle|^ellipse|^closest|^farthest|^at |^-?[\d.]+(?:px|%|deg)/;

const createGradientLine = (kind: string, text: string) => {
  if (kind === "linear") return createLine(text);
  return kind === "radial" ? createCircle(text) : createCone(text);
};

const OPPOSITES = new Map([
  ["left", "right"],
  ["right", "left"],
  ["top", "bottom"],
  ["bottom", "top"],
]);

const getPlaced = (words: readonly string[]) => {
  const isDown =
    words[0] === "top" || words[0] === "bottom" || words[1] === "left" || words[1] === "right";
  const places = [words[0], words[1] ?? "center"].map((word) =>
    word === "center"
      ? "50%"
      : word === "left" || word === "top"
        ? "0%"
        : OPPOSITES.has(word)
          ? "100%"
          : word,
  );
  return (isDown ? places.toReversed() : places).join(" ");
};

const getModernParts = (kind: string, parts: readonly string[]) => {
  const count = parts.findIndex((part) => readColor(splitTop(part, " ")[0]) !== undefined);
  const lead = parts.slice(0, Math.max(0, count));
  const stops = parts.slice(lead.length);
  if (lead.length === 0) return parts;
  const words = splitTop(lead[0], " ");
  if (kind === "linear") {
    const angle = getLength(lead[0], 0);
    if (angle !== undefined) return [`${90 - angle}deg`, ...stops];
    return [words.length === 2 ? `from ${lead[0]}` : `to ${OPPOSITES.get(words[0])}`, ...stops];
  }
  const isShaped = /circle|ellipse|side|corner|contain|cover/.test(lead[0]);
  const shape = (isShaped ? lead[0] : (lead[1] ?? ""))
    .replace("contain", "closest-side")
    .replace("cover", "farthest-corner");
  return [`${shape} at ${isShaped ? "50% 50%" : getPlaced(words)}`.trim(), ...stops];
};

const BLEND_RE = /(?:^| )in ([a-z\d-]+)(?: (shorter|longer|increasing|decreasing) hue)?/;

export const createGradient = (text: string) => {
  const flat = /^image\((.*)\)$/.exec(text);
  if (flat !== null) {
    const color = readColor(flat[1]);
    if (color === undefined) return undefined;
    const shade = getColorShade(color);
    return () => shade;
  }
  const gradient = /^(-webkit-)?(repeating-)?(linear|radial|conic)-gradient\((.*)\)$/.exec(text);
  if (gradient === null) return undefined;
  const listed = splitTop(gradient[4], ",");
  const parts = gradient[1] === undefined ? listed : getModernParts(gradient[3], listed);
  const way = BLEND_RE.exec(parts[0]);
  const lead = parts[0].replace(BLEND_RE, "").trim();
  const hasLine = LINE_RE.test(lead);
  const getCourse = createGradientLine(gradient[3], hasLine ? lead : "");
  const given = hasLine || way !== null ? parts.slice(1) : parts;
  const colors = (getStops(given, 1) ?? []).flatMap((stop) => stop.color ?? []);
  if (colors.length === 0) return undefined;
  const blend = readBlend(way?.[1], way?.[2] ?? "shorter", colors);
  if (blend === undefined) return undefined;
  let sized: Stop[] | undefined;
  let segments: Segment[] = [];
  let course: Course | undefined;
  let last: Area = { width: -1, height: -1 };
  return (area: Area, across: number, down: number) => {
    if (course === undefined || area.width !== last.width || area.height !== last.height) {
      course = getCourse(area);
      sized = getStops(given, course.length);
      segments = getSegments(sized ?? [], blend);
      last = area;
    }
    if (sized === undefined) return undefined;
    const place = course.getPlace(across, down);
    const start = sized[0].place;
    const period = sized[sized.length - 1].place - start;
    const isRepeated = gradient[2] !== undefined;
    if (isRepeated && period === 0) return getAverage(colors);
    const turned = (((place - start) % period) + period) % period;
    const shown = isRepeated ? start + turned : place;
    return segments.find((segment) => shown < segment.end)?.getShade(shown);
  };
};
