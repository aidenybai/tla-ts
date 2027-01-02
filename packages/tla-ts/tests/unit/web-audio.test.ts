import { describe, expect, it } from "vite-plus/test";
import { getSequence, print } from "./web-harness";

const getFloats = (text: string) => {
  const octets = Uint8Array.from((text.match(/\d+/g) ?? []).map(Number));
  return [...new Float32Array(octets.buffer)];
};

const getSamples = (values: readonly number[]) =>
  `WaveOfBytes(${getSequence(new Uint8Array(Float32Array.from(values).buffer))})`;

const evaluate = async (expressions: readonly string[], isNative: boolean) => {
  const printed = await print(
    expressions.map((expression) => `WaveBytes(${expression})`),
    { isNative },
  );
  return printed.map(getFloats);
};

const RATE = 8000;
const SIZE = 8;
const NOISE = [0.5, -0.25, 0.125, 1, -1, 0.75, 0.0625, -0.5];
const RAMP = Array.from({ length: SIZE }, (_value, index) => index / SIZE);

describe.each([
  { title: "the native signal functions", isNative: true },
  { title: "the TLA+ signal functions", isNative: false },
])("$title", (version) => {
  it("blends and scales channels", async () => {
    const [blended, scaled] = await evaluate(
      [
        `WaveBlend(<<<<WaveHalf, ${getSamples(NOISE)}>>, <<OneNum, Empty>>, <<OneNum, ${getSamples(RAMP)}>>>>)`,
        `WaveScaled(${getSamples(NOISE)}, ${getSamples(RAMP)})`,
      ],
      version.isNative,
    );
    expect(blended).toEqual(NOISE.map((sample, index) => sample / 2 + index / SIZE));
    expect(scaled).toEqual(NOISE.map((sample, index) => (sample * index) / SIZE));
  });

  it("transforms samples as the discrete Fourier transform does", async () => {
    const zeros = getSamples(NOISE.map(() => 0));
    const parts = await evaluate(
      [1, 2].map((part) => `WaveTurns(${getSamples(NOISE)}, ${zeros})[${part}]`),
      version.isNative,
    );
    const sum = (bin: number, turn: (angle: number) => number) =>
      NOISE.reduce(
        (total, sample, index) => total + sample * turn((-2 * Math.PI * bin * index) / SIZE),
        0,
      );
    for (let bin = 0; bin < SIZE; bin++) {
      expect(parts[0][bin]).toBeCloseTo(sum(bin, Math.cos), 6);
      expect(parts[1][bin]).toBeCloseTo(sum(bin, Math.sin), 6);
    }
  });

  it("plays an oscillator from its start", async () => {
    const wave = "[real |-> <<>>, imag |-> WaveSine, peak |-> OneNum]";
    const start = `NumDivide(NumFromInt(2), NumFromInt(${RATE}))`;
    const [played] = await evaluate(
      [
        `WaveSpun(${wave}, <<NumFromInt(1000)>>, ${start}, PosInf, 0, NumFromInt(${RATE}), ${SIZE}, Empty)[1]`,
      ],
      version.isNative,
    );
    for (let index = 0; index < SIZE; index++) {
      const expected = index < 2 ? 0 : Math.sin((2 * Math.PI * 1000 * (index - 2)) / RATE);
      expect(played[index]).toBeCloseTo(expected, 6);
    }
  });

  it("filters and convolves", async () => {
    const half = "NumNeg(WaveHalf)";
    const [filtered, convolved] = await evaluate(
      [
        `WaveFiltered(${getSamples(NOISE)}, <<<<<<OneNum>>, <<OneNum, ${half}>>>>>>, ${SIZE}, <<<<PosZero>>, <<PosZero>>>>)[1]`,
        `WaveConvolved(${getSamples(NOISE)}, <<OneNum, WaveHalf, WaveHalf>>, ${SIZE})`,
      ],
      version.isNative,
    );
    let last = 0;
    expect(filtered).toEqual(
      NOISE.map((sample) => {
        last = sample + last / 2;
        return Math.fround(last);
      }),
    );
    expect(convolved).toEqual(
      NOISE.map(
        (sample, index) => sample + ((NOISE[index - 1] ?? 0) + (NOISE[index - 2] ?? 0)) / 2,
      ),
    );
  });
});
