export type Samples = Float64Array<ArrayBuffer>;

const getValueAt = (values: Samples, index: number) =>
  values.length === 1 ? values[0] : values[index];

export interface BlendPart {
  readonly gain: number;
  readonly channel: Samples;
}

export const blendChannels = (parts: readonly BlendPart[]): Samples => {
  const blended = new Float64Array(parts[0].channel.length);
  for (let index = 0; index < blended.length; index++) {
    let sum = 0;
    for (let place = 0; place < parts.length; place++) {
      sum += parts[place].gain * parts[place].channel[index];
    }
    blended[index] = Math.fround(sum);
  }
  return blended;
};

export const scaleChannel = (channel: Samples, gains: Samples): Samples => {
  const scaled = new Float64Array(channel.length);
  for (let index = 0; index < scaled.length; index++) {
    scaled[index] = Math.fround(channel[index] * getValueAt(gains, index));
  }
  return scaled;
};

export interface Spectrum {
  readonly real: Samples;
  readonly imag: Samples;
}

export const transformSamples = (real: Samples, imag: Samples): Spectrum => {
  const size = real.length;
  if (size === 1) return { real, imag };
  const half = size / 2;
  const evens = { real: new Float64Array(half), imag: new Float64Array(half) };
  const odds = { real: new Float64Array(half), imag: new Float64Array(half) };
  for (let index = 0; index < half; index++) {
    evens.real[index] = real[2 * index];
    evens.imag[index] = imag[2 * index];
    odds.real[index] = real[2 * index + 1];
    odds.imag[index] = imag[2 * index + 1];
  }
  const even = transformSamples(evens.real, evens.imag);
  const odd = transformSamples(odds.real, odds.imag);
  const joined = { real: new Float64Array(size), imag: new Float64Array(size) };
  for (let index = 0; index < half; index++) {
    const angle = (Math.PI * (0 - 2 * index)) / size;
    const cos = Math.cos(angle);
    const sin = Math.sin(angle);
    const turnedReal = odd.real[index] * cos - odd.imag[index] * sin;
    const turnedImag = odd.real[index] * sin + odd.imag[index] * cos;
    joined.real[index] = even.real[index] + turnedReal;
    joined.imag[index] = even.imag[index] + turnedImag;
    joined.real[index + half] = even.real[index] - turnedReal;
    joined.imag[index + half] = even.imag[index] - turnedImag;
  }
  return joined;
};

const sumHarmonics = (real: Samples, imag: Samples, most: number, phase: number) => {
  const angle = 2 * Math.PI * phase;
  const cos = Math.cos(angle);
  const twice = 2 * cos;
  let odd = 0;
  let nextOdd = 0;
  let even = 0;
  let nextEven = 0;
  const hasCosines = real.length > 0;
  for (let harmonic = most; harmonic >= 1; harmonic--) {
    const lastOdd = odd;
    odd = imag[harmonic] + twice * odd - nextOdd;
    nextOdd = lastOdd;
    if (hasCosines) {
      const lastEven = even;
      even = real[harmonic] + twice * even - nextEven;
      nextEven = lastEven;
    }
  }
  const sines = odd * Math.sin(angle);
  return hasCosines ? sines + (even * cos - nextEven) : sines;
};

export interface Oscillation {
  readonly real: Samples;
  readonly imag: Samples;
  readonly peak: number;
  readonly frequencies: Samples;
  readonly start: number;
  readonly end: number;
  readonly frame: number;
  readonly rate: number;
  readonly count: number;
  readonly phase: number | undefined;
}

export const runOscillator = (oscillation: Oscillation) => {
  const channel = new Float64Array(oscillation.count);
  const nyquist = oscillation.rate * 0.5;
  let phase = oscillation.phase;
  for (let index = 0; index < channel.length; index++) {
    const time = (oscillation.frame + index) / oscillation.rate;
    if (time < oscillation.start || !(time < oscillation.end)) continue;
    const frequency = getValueAt(oscillation.frequencies, index);
    phase ??= frequency * (time - oscillation.start);
    const harmonics = nyquist / Math.abs(frequency);
    const most =
      harmonics < oscillation.imag.length ? Math.ceil(harmonics) - 1 : oscillation.imag.length - 1;
    channel[index] =
      most === 0
        ? 0
        : Math.fround(
            sumHarmonics(oscillation.real, oscillation.imag, most, phase) / oscillation.peak,
          );
    const next = phase + frequency / oscillation.rate;
    phase = next - Math.floor(next);
  }
  return { channel, phase };
};

export interface Filter {
  readonly forward: Samples;
  readonly back: Samples;
}

export interface FilterMemory {
  readonly inputs: Samples;
  readonly outputs: Samples;
}

export const filterChannel = (
  channel: Samples,
  filters: readonly Filter[],
  memory: FilterMemory,
): Samples => {
  const filtered = new Float64Array(channel.length);
  const inputs = memory.inputs;
  const outputs = memory.outputs;
  for (let index = 0; index < filtered.length; index++) {
    const filter = filters.length === 1 ? filters[0] : filters[index];
    const forward = filter.forward;
    const back = filter.back;
    const input = channel[index];
    const order = Math.max(forward.length, back.length);
    let sum = forward[0] * input;
    for (let place = 1; place < order; place++) {
      if (place < forward.length) sum += forward[place] * inputs[place - 1];
      if (place < back.length) sum -= back[place] * outputs[place - 1];
    }
    if (inputs.length > 0) {
      inputs.copyWithin(1, 0);
      inputs[0] = input;
    }
    if (outputs.length > 0) {
      outputs.copyWithin(1, 0);
      outputs[0] = sum;
    }
    filtered[index] = Math.fround(sum);
  }
  return filtered;
};

export const convolveChannel = (past: Samples, response: Samples, count: number): Samples => {
  const convolved = new Float64Array(count);
  for (let index = 0; index < count; index++) {
    const last = past.length - count + index;
    const taps = Math.min(response.length, last + 1);
    let sum = 0;
    for (let tap = 0; tap < taps; tap++) sum += response[tap] * past[last - tap];
    convolved[index] = Math.fround(sum);
  }
  return convolved;
};
