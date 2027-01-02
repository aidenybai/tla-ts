const MODULUS = 2_147_483_647;
const LATTICE = 256;
const PERLIN = 4096;

export interface Noise {
  frequencies: number[];
  octaves: number;
  seed: number;
  isFractal: boolean;
  /** The rectangle whose edges fit each other, as left, top, width and height, or nothing. */
  tile: number[] | null;
}

interface Stitch {
  width: number;
  height: number;
  wrapX: number;
  wrapY: number;
}

const getNext = (seed: number) => {
  const result = 16_807 * (seed % 127_773) - 2836 * Math.floor(seed / 127_773);
  return result <= 0 ? result + MODULUS : result;
};

const getSeed = (given: number) => {
  const seed = Math.trunc(given);
  const start = seed <= 0 ? -(seed % (MODULUS - 1)) + 1 : seed;
  return Math.min(start, MODULUS - 1);
};

const createLattice = (given: number) => {
  let seed = getSeed(given);
  const gradients = Array.from({ length: 4 }, () => new Float64Array((2 * LATTICE + 2) * 2));
  const selector = new Int32Array(2 * LATTICE + 2);
  const draw = () => {
    seed = getNext(seed);
    return ((seed % (2 * LATTICE)) - LATTICE) / LATTICE;
  };
  for (const gradient of gradients) {
    let place = 0;
    while (place < LATTICE) {
      const vector = [draw(), draw()];
      const size = Math.hypot(vector[0], vector[1]);
      if (size === 0 || size > 1) continue;
      gradient[place * 2] = vector[0] / size;
      gradient[place * 2 + 1] = vector[1] / size;
      place += 1;
    }
  }
  for (let place = 0; place < LATTICE; place += 1) selector[place] = place;
  for (let place = LATTICE - 1; place > 0; place -= 1) {
    seed = getNext(seed);
    const other = seed % LATTICE;
    const kept = selector[place];
    selector[place] = selector[other];
    selector[other] = kept;
  }
  for (let place = 0; place < LATTICE + 2; place += 1) {
    selector[LATTICE + place] = selector[place];
    for (const gradient of gradients) {
      gradient[(LATTICE + place) * 2] = gradient[place * 2];
      gradient[(LATTICE + place) * 2 + 1] = gradient[place * 2 + 1];
    }
  }
  return { gradients, selector };
};

const getCurved = (share: number) => share * share * (3 - 2 * share);

const mix = (share: number, from: number, end: number) => from + share * (end - from);

const getFitted = (frequency: number, length: number) => {
  if (frequency === 0) return 0;
  const low = Math.floor(length * frequency) / length;
  const high = Math.ceil(length * frequency) / length;
  return frequency / low < high / frequency ? low : high;
};

/** The turbulence function of Filter Effects 1 §9.21, for a channel at a point. */
export const createNoise = (noise: Noise) => {
  const lattice = createLattice(noise.seed);
  const tile = noise.tile;
  const frequencies =
    tile === null
      ? noise.frequencies
      : noise.frequencies.map((frequency, axis) => getFitted(frequency, tile[2 + axis]));
  const getStitch = (): Stitch | null => {
    if (tile === null) return null;
    const [width, height] = frequencies.map((frequency, axis) =>
      Math.floor(tile[2 + axis] * frequency + 0.5),
    );
    return {
      width,
      height,
      wrapX: Math.trunc(tile[0] * frequencies[0] + PERLIN + width),
      wrapY: Math.trunc(tile[1] * frequencies[1] + PERLIN + height),
    };
  };
  const getNoise = (channel: number, pointX: number, pointY: number, stitch: Stitch | null) => {
    const gradient = lattice.gradients[channel];
    const wholeX = Math.trunc(pointX + PERLIN);
    const wholeY = Math.trunc(pointY + PERLIN);
    const restX = pointX + PERLIN - wholeX;
    const restY = pointY + PERLIN - wholeY;
    const wrapX = (place: number) =>
      (stitch !== null && place >= stitch.wrapX ? place - stitch.width : place) & 255;
    const wrapY = (place: number) =>
      (stitch !== null && place >= stitch.wrapY ? place - stitch.height : place) & 255;
    const [near, far] = [lattice.selector[wrapX(wholeX)], lattice.selector[wrapX(wholeX + 1)]];
    const [above, below] = [wrapY(wholeY), wrapY(wholeY + 1)];
    const getPart = (place: number, across: number, down: number) =>
      across * gradient[place * 2] + down * gradient[place * 2 + 1];
    const share = getCurved(restX);
    const upper = mix(
      share,
      getPart(lattice.selector[near + above], restX, restY),
      getPart(lattice.selector[far + above], restX - 1, restY),
    );
    const lower = mix(
      share,
      getPart(lattice.selector[near + below], restX, restY - 1),
      getPart(lattice.selector[far + below], restX - 1, restY - 1),
    );
    return mix(getCurved(restY), upper, lower);
  };
  return (channel: number, pointX: number, pointY: number) => {
    let stitch = getStitch();
    let [placeX, placeY] = [pointX * frequencies[0], pointY * frequencies[1]];
    let sum = 0;
    for (let octave = 0; octave < noise.octaves; octave += 1) {
      const part = getNoise(channel, placeX, placeY, stitch);
      sum += (noise.isFractal ? part : Math.abs(part)) / 2 ** octave;
      placeX *= 2;
      placeY *= 2;
      if (stitch !== null) {
        stitch = {
          width: stitch.width * 2,
          height: stitch.height * 2,
          wrapX: 2 * stitch.wrapX - PERLIN,
          wrapY: 2 * stitch.wrapY - PERLIN,
        };
      }
    }
    return noise.isFractal ? (sum + 1) / 2 : sum;
  };
};
