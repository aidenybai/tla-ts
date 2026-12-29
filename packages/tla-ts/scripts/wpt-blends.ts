type Channels = readonly number[];

const getHardLight = (below: number, top: number) =>
  top <= 0.5 ? below * 2 * top : below + (2 * top - 1) - below * (2 * top - 1);

const getSoftLight = (below: number, top: number) => {
  if (top <= 0.5) return below - (1 - 2 * top) * below * (1 - below);
  const lifted = below <= 0.25 ? ((16 * below - 12) * below + 4) * below : Math.sqrt(below);
  return below + (2 * top - 1) * (lifted - below);
};

const SEPARABLE = new Map<string, (below: number, top: number) => number>([
  ["multiply", (below, top) => below * top],
  ["screen", (below, top) => below + top - below * top],
  ["overlay", (below, top) => getHardLight(top, below)],
  ["darken", Math.min],
  ["lighten", Math.max],
  [
    "color-dodge",
    (below, top) => (below === 0 ? 0 : top === 1 ? 1 : Math.min(1, below / (1 - top))),
  ],
  [
    "color-burn",
    (below, top) => (below === 1 ? 1 : top === 0 ? 0 : 1 - Math.min(1, (1 - below) / top)),
  ],
  ["hard-light", getHardLight],
  ["soft-light", getSoftLight],
  ["difference", (below, top) => Math.abs(below - top)],
  ["exclusion", (below, top) => below + top - 2 * below * top],
]);

const getLight = (color: Channels) => 0.3 * color[0] + 0.59 * color[1] + 0.11 * color[2];

const getSaturation = (color: Channels) => Math.max(...color) - Math.min(...color);

const setLight = (color: Channels, light: number) => {
  const shift = light - getLight(color);
  const moved = color.map((channel) => channel + shift);
  const least = Math.min(...moved);
  const most = Math.max(...moved);
  const raised =
    least < 0
      ? moved.map((channel) => light + ((channel - light) * light) / (light - least))
      : moved;
  return most > 1
    ? raised.map((channel) => light + ((channel - light) * (1 - light)) / (most - light))
    : raised;
};

const setSaturation = (color: Channels, saturation: number) => {
  const least = Math.min(...color);
  const range = Math.max(...color) - least;
  return color.map((channel) => (range === 0 ? 0 : ((channel - least) * saturation) / range));
};

const JOINED = new Map<string, (below: Channels, top: Channels) => Channels>([
  ["hue", (below, top) => setLight(setSaturation(top, getSaturation(below)), getLight(below))],
  [
    "saturation",
    (below, top) => setLight(setSaturation(below, getSaturation(top)), getLight(below)),
  ],
  ["color", (below, top) => setLight(top, getLight(below))],
  ["luminosity", (below, top) => setLight(below, getLight(top))],
]);

export const isBlendMode = (mode: string) => SEPARABLE.has(mode) || JOINED.has(mode);

/** The color of an opaque top over an opaque ground, in shares of a channel (Compositing 1 §10). */
export const mixChannels = (mode: string, over: Channels, ground: Channels) => {
  const joined = JOINED.get(mode);
  const getMixed = SEPARABLE.get(mode);
  return (
    joined?.(ground, over) ??
    ground.map((channel, index) => getMixed?.(channel, over[index]) ?? over[index])
  );
};

const getChannels = (color: number) =>
  [65_536, 256, 1].map((unit) => (Math.floor(color / unit) % 256) / 255);

/** The same as mixChannels for packed colors. */
export const mixBlended = (mode: string, top: number, below: number) =>
  mixChannels(mode, getChannels(top), getChannels(below)).reduce(
    (sum, channel) => sum * 256 + Math.round(Math.min(1, Math.max(0, channel)) * 255),
    0,
  );
