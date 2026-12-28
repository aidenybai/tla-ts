export interface Shade {
  value: number;
  alpha: number;
}

export interface Area {
  width: number;
  height: number;
}

interface Stop {
  place: number;
  channels: number[];
}

interface Course {
  length: number;
  getPlace: (across: number, down: number) => number;
}

interface GradientLine {
  isGiven: boolean;
  getCourse: (area: Area) => Course;
}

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

export const getLength = (text: string, whole: number) => {
  const sum = /^calc\((-?[\d.]+)% ([+-]) ([\d.]+)px\)$/.exec(text);
  if (sum !== null) {
    return (Number(sum[1]) / 100) * whole + (sum[2] === "-" ? -1 : 1) * Number(sum[3]);
  }
  if (text === "0") return 0;
  const number = /^(-?[\d.]+(?:e-?\d+)?)(px|%|deg)$/.exec(text);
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

const getDirection = (text: string, area: Area) => {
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

const createLine = (text: string): GradientLine => ({
  isGiven: /^to |deg$/.test(text),
  getCourse: (area) => {
    const [wide, tall] = getDirection(text, area);
    const length = Math.abs(area.width * wide) + Math.abs(area.height * tall);
    return {
      length,
      getPlace: (across, down) =>
        (across - area.width / 2) * wide + (down - area.height / 2) * tall + length / 2,
    };
  },
});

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

const createCircle = (text: string): GradientLine => ({
  isGiven: /^(?:circle|ellipse|closest|farthest|at |-?[\d.]+(?:px|%))/.test(text),
  getCourse: (area) => {
    const [centerX = 0, centerY = 0] = getCenter(text, area);
    const radii = getRadii(text, area, centerX, centerY);
    const [radiusX, radiusY] = radii.map((radius) => Math.max(LEAST_RADIUS, radius));
    return {
      length: radiusX,
      getPlace: (across, down) =>
        Math.hypot((across - centerX) / radiusX, (down - centerY) / radiusY) * radiusX,
    };
  },
});

const createCone = (text: string): GradientLine => ({
  isGiven: /^(?:from|at) /.test(text),
  getCourse: (area) => {
    const [centerX = 0, centerY = 0] = getCenter(text, area);
    const from = Number(/^from (-?[\d.]+)deg/.exec(text)?.[1] ?? 0);
    return {
      length: 360,
      getPlace: (across, down) => {
        const angle = (Math.atan2(across - centerX, centerY - down) * 180) / Math.PI - from;
        return ((angle % 360) + 360) % 360;
      },
    };
  },
});

const createGradientLine = (kind: string, text: string) => {
  if (kind === "linear") return createLine(text);
  return kind === "radial" ? createCircle(text) : createCone(text);
};

export const createGradient = (text: string) => {
  const flat = /^image\((.*)\)$/.exec(text);
  if (flat !== null) {
    const channels = getChannels(flat[1]);
    if (channels === undefined) return undefined;
    const shade = mixStops([{ place: 0, channels }], 0);
    return () => shade;
  }
  const gradient = /^(repeating-)?(linear|radial|conic)-gradient\((.*)\)$/.exec(text);
  if (gradient === null) return undefined;
  const parts = splitTop(gradient[3], ",");
  const line = createGradientLine(gradient[2], parts[0]);
  const given = line.isGiven ? parts.slice(1) : parts;
  if (getStops(given, 1) === undefined) return undefined;
  let sized: Stop[] | undefined;
  let course: Course | undefined;
  let last: Area = { width: -1, height: -1 };
  return (area: Area, across: number, down: number) => {
    if (course === undefined || area.width !== last.width || area.height !== last.height) {
      course = line.getCourse(area);
      sized = getStops(given, course.length);
      last = area;
    }
    if (sized === undefined) return undefined;
    const place = course.getPlace(across, down);
    const start = sized[0].place;
    const period = sized[sized.length - 1].place - start;
    const isRepeated = gradient[1] !== undefined && period > 0;
    const turned = (((place - start) % period) + period) % period;
    return mixStops(sized, isRepeated ? start + turned : place);
  };
};
