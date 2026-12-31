export interface Shade {
  value: number;
  alpha: number;
  isGuarded?: boolean;
}

export type Triple = [number, number, number];

type Matrix = [Triple, Triple, Triple];

type Component = number | undefined;

interface ColorSpace {
  kinds: [string, string, string];
  toXyz: (parts: Triple) => Triple;
  fromXyz: (xyz: Triple) => Triple;
  /** How much color a color needs at least for its hue to mean something. */
  leastColor: number;
}

export interface SpacedColor {
  space: ColorSpace;
  parts: Component[];
  alpha: Component;
  isLegacy: boolean;
}

export interface Blend {
  space: ColorSpace;
  hue: string;
}

const multiply = (matrix: Matrix, vector: Triple): Triple => [
  matrix[0][0] * vector[0] + matrix[0][1] * vector[1] + matrix[0][2] * vector[2],
  matrix[1][0] * vector[0] + matrix[1][1] * vector[1] + matrix[1][2] * vector[2],
  matrix[2][0] * vector[0] + matrix[2][1] * vector[1] + matrix[2][2] * vector[2],
];

const invert = (matrix: Matrix): Matrix => {
  const cross = (left: Triple, right: Triple): Triple => [
    left[1] * right[2] - left[2] * right[1],
    left[2] * right[0] - left[0] * right[2],
    left[0] * right[1] - left[1] * right[0],
  ];
  const columns = [
    cross(matrix[1], matrix[2]),
    cross(matrix[2], matrix[0]),
    cross(matrix[0], matrix[1]),
  ];
  const whole =
    matrix[0][0] * columns[0][0] + matrix[0][1] * columns[0][1] + matrix[0][2] * columns[0][2];
  const getRow = (row: number): Triple => [
    columns[0][row] / whole,
    columns[1][row] / whole,
    columns[2][row] / whole,
  ];
  return [getRow(0), getRow(1), getRow(2)];
};

const mapTriple = (parts: Triple, change: (part: number) => number): Triple => [
  change(parts[0]),
  change(parts[1]),
  change(parts[2]),
];

const D50_TO_D65: Matrix = [
  [0.955473421488075, -0.02309845494876471, 0.06325924320057072],
  [-0.0283697093338637, 1.0099953980813041, 0.021041441191917323],
  [0.012314014864481998, -0.020507649298898964, 1.330365926242124],
];
const D65_TO_D50 = invert(D50_TO_D65);

const SRGB_TO_XYZ: Matrix = [
  [506_752 / 1_228_815, 87_881 / 245_763, 12_673 / 70_218],
  [87_098 / 409_605, 175_762 / 245_763, 12_673 / 175_545],
  [7918 / 409_605, 87_881 / 737_289, 1_001_167 / 1_053_270],
];
const P3_TO_XYZ: Matrix = [
  [608_311 / 1_250_200, 189_793 / 714_400, 198_249 / 1_000_160],
  [35_783 / 156_275, 247_089 / 357_200, 198_249 / 2_500_400],
  [0, 32_229 / 714_400, 5_220_557 / 5_000_800],
];
const A98_TO_XYZ: Matrix = [
  [573_536 / 994_567, 263_643 / 1_420_810, 187_206 / 994_567],
  [591_459 / 1_989_134, 6_239_551 / 9_945_670, 374_412 / 4_972_835],
  [53_769 / 1_989_134, 351_524 / 4_972_835, 4_929_758 / 4_972_835],
];
const REC2020_TO_XYZ: Matrix = [
  [63_426_534 / 99_577_255, 20_160_776 / 139_408_157, 47_086_771 / 278_816_314],
  [26_158_966 / 99_577_255, 472_592_308 / 697_040_785, 8_267_143 / 139_408_157],
  [0, 19_567_812 / 697_040_785, 295_819_943 / 278_816_314],
];
const PROPHOTO_TO_XYZ_D50: Matrix = [
  [0.7977666449006423, 0.13518129740053308, 0.0313477341283922],
  [0.2880748288194013, 0.711835234241873, 0.00008993693872564],
  [0, 0, 0.8251046025104602],
];
const XYZ_TO_CONES: Matrix = [
  [0.819022437996703, 0.3619062600528904, -0.1288737815209879],
  [0.0329836539323885, 0.9292868615863434, 0.0361446663506424],
  [0.0481771893596242, 0.2642395317527308, 0.6335478284694309],
];
const CONES_TO_XYZ = invert(XYZ_TO_CONES);
const CONES_TO_OKLAB: Matrix = [
  [0.210454268309314, 0.7936177747023054, -0.0040720430116193],
  [1.9779985324311684, -2.42859224204858, 0.450593709617411],
  [0.0259040424655478, 0.7827717124575296, -0.8086757549230774],
];
const OKLAB_TO_CONES = invert(CONES_TO_OKLAB);

const createCurve = (decode: (size: number) => number) => (part: number) =>
  Math.sign(part) * decode(Math.abs(part));

const decodeSrgb = createCurve((size) =>
  size <= 0.04045 ? size / 12.92 : ((size + 0.055) / 1.055) ** 2.4,
);
const encodeSrgb = createCurve((size) =>
  size > 0.0031308 ? 1.055 * size ** (1 / 2.4) - 0.055 : 12.92 * size,
);

const keepPart = (part: number) => part;

const keepParts = (parts: Triple) => parts;

const NO_HUE = -1;

const createRgb = (
  matrix: Matrix,
  decode: (part: number) => number,
  encode: (part: number) => number,
): ColorSpace => {
  const inverse = invert(matrix);
  return {
    kinds: ["red", "green", "blue"],
    toXyz: (parts) => multiply(matrix, mapTriple(parts, decode)),
    fromXyz: (xyz) => mapTriple(multiply(inverse, xyz), encode),
    leastColor: NO_HUE,
  };
};

const createPolar = (base: ColorSpace, leastColor: number): ColorSpace => ({
  kinds: ["lightness", "color", "hue"],
  toXyz: (parts) => {
    const angle = (parts[2] * Math.PI) / 180;
    return base.toXyz([parts[0], parts[1] * Math.cos(angle), parts[1] * Math.sin(angle)]);
  },
  fromXyz: (xyz) => {
    const flat = base.fromXyz(xyz);
    const angle = (Math.atan2(flat[2], flat[1]) * 180) / Math.PI;
    return [flat[0], Math.hypot(flat[1], flat[2]), angle < 0 ? angle + 360 : angle];
  },
  leastColor,
});

const SRGB = createRgb(SRGB_TO_XYZ, decodeSrgb, encodeSrgb);

const LAB_WHITE: Triple = [0.3457 / 0.3585, 1, (1 - 0.3457 - 0.3585) / 0.3585];
const LAB_EPSILON = 216 / 24_389;
const LAB_KAPPA = 24_389 / 27;

const LAB: ColorSpace = {
  kinds: ["lightness", "opponent-a", "opponent-b"],
  toXyz: (parts) => {
    const middle = (parts[0] + 16) / 116;
    const red = parts[1] / 500 + middle;
    const blue = middle - parts[2] / 200;
    const getShare = (share: number) =>
      share ** 3 > LAB_EPSILON ? share ** 3 : (116 * share - 16) / LAB_KAPPA;
    const bright = parts[0] > LAB_KAPPA * LAB_EPSILON ? middle ** 3 : parts[0] / LAB_KAPPA;
    return multiply(D50_TO_D65, [
      getShare(red) * LAB_WHITE[0],
      bright * LAB_WHITE[1],
      getShare(blue) * LAB_WHITE[2],
    ]);
  },
  fromXyz: (xyz) => {
    const warm = multiply(D65_TO_D50, xyz);
    const getRoot = (index: number) => {
      const share = warm[index] / LAB_WHITE[index];
      return share > LAB_EPSILON ? Math.cbrt(share) : (LAB_KAPPA * share + 16) / 116;
    };
    const middle = getRoot(1);
    return [116 * middle - 16, 500 * (getRoot(0) - middle), 200 * (middle - getRoot(2))];
  },
  leastColor: NO_HUE,
};

const OKLAB: ColorSpace = {
  kinds: ["lightness", "opponent-a", "opponent-b"],
  toXyz: (parts) =>
    multiply(
      CONES_TO_XYZ,
      mapTriple(multiply(OKLAB_TO_CONES, parts), (cone) => cone ** 3),
    ),
  fromXyz: (xyz) =>
    multiply(
      CONES_TO_OKLAB,
      mapTriple(multiply(XYZ_TO_CONES, xyz), (cone) => Math.cbrt(cone)),
    ),
  leastColor: NO_HUE,
};

const getHueOf = (parts: Triple) => {
  const most = Math.max(...parts);
  const spread = most - Math.min(...parts);
  if (spread === 0) return 0;
  if (most === parts[0]) {
    return ((parts[1] - parts[2]) / spread + (parts[1] < parts[2] ? 6 : 0)) * 60;
  }
  return most === parts[1]
    ? ((parts[2] - parts[0]) / spread + 2) * 60
    : ((parts[0] - parts[1]) / spread + 4) * 60;
};

const getHslRgb = (parts: Triple): Triple => {
  const [hue, saturation, lightness] = [parts[0], parts[1] / 100, parts[2] / 100];
  const reach = saturation * Math.min(lightness, 1 - lightness);
  const getPart = (offset: number) => {
    const turn = (((offset + hue / 30) % 12) + 12) % 12;
    return lightness - reach * Math.max(-1, Math.min(turn - 3, 9 - turn, 1));
  };
  return [getPart(0), getPart(8), getPart(4)];
};

const HSL: ColorSpace = {
  kinds: ["hue", "color", "lightness"],
  toXyz: (parts) => SRGB.toXyz(getHslRgb(parts)),
  fromXyz: (xyz) => {
    const parts = SRGB.fromXyz(xyz);
    const most = Math.max(...parts);
    const least = Math.min(...parts);
    const lightness = (most + least) / 2;
    const reach = Math.min(lightness, 1 - lightness);
    const saturation = reach === 0 || most === least ? 0 : (most - lightness) / reach;
    const hue = getHueOf(parts);
    return saturation < 0
      ? [(hue + 180) % 360, -saturation * 100, lightness * 100]
      : [hue, saturation * 100, lightness * 100];
  },
  leastColor: 0.001,
};

const HWB: ColorSpace = {
  kinds: ["hue", "whiteness", "blackness"],
  toXyz: (parts) => {
    const white = parts[1] / 100;
    const black = parts[2] / 100;
    if (white + black >= 1) {
      const gray = white / (white + black);
      return SRGB.toXyz([gray, gray, gray]);
    }
    return SRGB.toXyz(
      mapTriple(getHslRgb([parts[0], 100, 50]), (part) => part * (1 - white - black) + white),
    );
  },
  fromXyz: (xyz) => {
    const parts = SRGB.fromXyz(xyz);
    return [getHueOf(parts), Math.min(...parts) * 100, (1 - Math.max(...parts)) * 100];
  },
  leastColor: 0.001,
};

const createXyz = (
  toXyz: (parts: Triple) => Triple,
  fromXyz: (parts: Triple) => Triple,
): ColorSpace => ({ kinds: ["red", "green", "blue"], toXyz, fromXyz, leastColor: NO_HUE });

const XYZ = createXyz(keepParts, keepParts);

const decodeProphoto = createCurve((size) => (size <= 16 / 512 ? size / 16 : size ** 1.8));
const encodeProphoto = createCurve((size) => (size >= 1 / 512 ? size ** (1 / 1.8) : 16 * size));
const XYZ_D50_TO_PROPHOTO = invert(PROPHOTO_TO_XYZ_D50);

const PROPHOTO = createXyz(
  (parts) => multiply(D50_TO_D65, multiply(PROPHOTO_TO_XYZ_D50, mapTriple(parts, decodeProphoto))),
  (xyz) => mapTriple(multiply(XYZ_D50_TO_PROPHOTO, multiply(D65_TO_D50, xyz)), encodeProphoto),
);

const DISPLAY_P3 = createRgb(P3_TO_XYZ, decodeSrgb, encodeSrgb);

const SPACES = new Map<string, ColorSpace>([
  ["srgb", SRGB],
  ["srgb-linear", createRgb(SRGB_TO_XYZ, keepPart, keepPart)],
  ["display-p3", DISPLAY_P3],
  ["display-p3-linear", createRgb(P3_TO_XYZ, keepPart, keepPart)],
  [
    "a98-rgb",
    createRgb(
      A98_TO_XYZ,
      createCurve((size) => size ** (563 / 256)),
      createCurve((size) => size ** (256 / 563)),
    ),
  ],
  ["prophoto-rgb", PROPHOTO],
  [
    "rec2020",
    createRgb(
      REC2020_TO_XYZ,
      createCurve((size) => size ** 2.4),
      createCurve((size) => size ** (1 / 2.4)),
    ),
  ],
  ["xyz", XYZ],
  ["xyz-d65", XYZ],
  [
    "xyz-d50",
    createXyz(
      (parts) => multiply(D50_TO_D65, parts),
      (xyz) => multiply(D65_TO_D50, xyz),
    ),
  ],
  ["lab", LAB],
  ["lch", createPolar(LAB, 0.0015)],
  ["oklab", OKLAB],
  ["oklch", createPolar(OKLAB, 0.000004)],
  ["hsl", HSL],
  ["hwb", HWB],
]);

const TRANSPARENT: SpacedColor = { space: SRGB, parts: [0, 0, 0], alpha: 0, isLegacy: true };

export const readColor = (text: string): SpacedColor | undefined => {
  if (text === "transparent") return TRANSPARENT;
  const written = /^([a-z]+)\(([^()]*)\)$/.exec(text);
  if (written === null) return undefined;
  const isLegacy = written[1].startsWith("rgb");
  const words = written[2].split(/[\s,/]+/);
  const space = SPACES.get(
    isLegacy ? "srgb" : written[1] === "color" ? (words.shift() ?? "") : written[1],
  );
  const numbers = words.map((word) =>
    word === "none" ? undefined : Number(word.replace(/%$/, "")),
  );
  if (space === undefined || numbers.length < 3 || numbers.length > 4) return undefined;
  if (numbers.some((number) => Number.isNaN(number))) return undefined;
  const parts = numbers.slice(0, 3);
  return {
    space,
    parts: isLegacy ? parts.map((part) => (part ?? 0) / 255) : parts,
    alpha: numbers.length === 4 ? numbers[3] : 1,
    isLegacy,
  };
};

const fillParts = (parts: readonly Component[]): Triple => [
  parts[0] ?? 0,
  parts[1] ?? 0,
  parts[2] ?? 0,
];

const isCarried = (color: SpacedColor, space: ColorSpace, kind: string) => {
  const place = color.space.kinds.indexOf(kind);
  if (place !== -1) return color.parts[place] === undefined;
  const rest = color.space.kinds.filter((other) => !space.kinds.includes(other));
  return rest.every((other) => color.parts[color.space.kinds.indexOf(other)] === undefined);
};

const convertColor = (color: SpacedColor, space: ColorSpace): Component[] => {
  if (color.space === space) return color.parts;
  const parts: Component[] = space.fromXyz(color.space.toXyz(fillParts(color.parts)));
  const hue = space.kinds.indexOf("hue");
  const richness = space.kinds.indexOf("color");
  if (hue !== -1) {
    const isGray =
      richness === -1
        ? (parts[1] ?? 0) + (parts[2] ?? 0) >= 100 - space.leastColor
        : (parts[richness] ?? 0) <= space.leastColor;
    if (isGray) parts[hue] = undefined;
    if (isGray && richness !== -1) parts[richness] = 0;
  }
  return parts.map((part, index) =>
    isCarried(color, space, space.kinds[index]) ? undefined : part,
  );
};

const turnHue = (from: number, target: number, way: string) => {
  const start = ((from % 360) + 360) % 360;
  const spread = (((target % 360) + 360) % 360) - start;
  if (way === "increasing") return start + (spread < 0 ? spread + 360 : spread);
  if (way === "decreasing") return start + (spread > 0 ? spread - 360 : spread);
  if (way === "longer") {
    if (spread > 0 && spread < 180) return start + spread - 360;
    return start + (spread > -180 && spread <= 0 ? spread + 360 : spread);
  }
  if (spread > 180) return start + spread - 360;
  return start + (spread < -180 ? spread + 360 : spread);
};

const getByte = (part: number) => Math.round(Math.min(Math.max(part, 0), 1) * 255);

const getShade = (space: ColorSpace, parts: Triple, alpha: number): Shade => {
  const shown = space === SRGB ? parts : SRGB.fromXyz(space.toXyz(parts));
  return {
    value: getByte(shown[0]) * 65_536 + getByte(shown[1]) * 256 + getByte(shown[2]),
    alpha: Math.min(Math.max(alpha, 0), 1),
  };
};

/** The sRGB value of a color of linear parts whose primaries are given for the white D50. */
export const getProfiledValue = (primaries: Matrix, parts: Triple) =>
  getShade(XYZ, multiply(D50_TO_D65, multiply(primaries, parts)), 1).value;

export const getDisplayP3Value = (parts: Triple) => getShade(DISPLAY_P3, parts, 1).value;

// https://drafts.csswg.org/css-color-4/#color-syntax-legacy
export const getByteAlpha = (alpha: number) => getByte(alpha) / 255;

export const getColorShade = (color: SpacedColor) =>
  getShade(color.space, fillParts(color.parts), getByteAlpha(color.alpha ?? 0));

export const readBlend = (
  space: string | undefined,
  hue: string,
  colors: readonly SpacedColor[],
) => {
  const isLegacy = colors.every((color) => color.isLegacy);
  const known = SPACES.get(space ?? (isLegacy ? "srgb" : "oklab"));
  return known === undefined ? undefined : { space: known, hue };
};

export const createRamp = (blend: Blend, left: SpacedColor, right: SpacedColor) => {
  const space = blend.space;
  const first = convertColor(left, space);
  const last = convertColor(right, space);
  const from = fillParts(first.map((part, index) => part ?? last[index]));
  const target = fillParts(last.map((part, index) => part ?? first[index]));
  const hue = space.kinds.indexOf("hue");
  if (hue !== -1) {
    const start = ((from[hue] % 360) + 360) % 360;
    target[hue] = turnHue(from[hue], target[hue], blend.hue);
    from[hue] = start;
  }
  const alphas = [left.alpha ?? right.alpha ?? 1, right.alpha ?? left.alpha ?? 1];
  return (share: number): Shade => {
    const alpha = alphas[0] * (1 - share) + alphas[1] * share;
    const mix = (index: number) => {
      if (index === hue) return from[index] * (1 - share) + target[index] * share;
      if (alpha === 0) return 0;
      return (from[index] * alphas[0] * (1 - share) + target[index] * alphas[1] * share) / alpha;
    };
    return getShade(space, [mix(0), mix(1), mix(2)], alpha);
  };
};
