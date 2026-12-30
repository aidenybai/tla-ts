import { readFileSync } from "node:fs";
import { join } from "node:path";
import { COLORS, getBox, getSvg, getText, type Figure } from "#figures/style";

interface Benchmark {
  name: string;
  states: number;
  tlaTs: number;
  tlc: number | undefined;
  others: (number | undefined)[];
}

const TLC_LIMIT = 90;
const BENCHMARKS: Benchmark[] = [
  {
    name: "FastPaxos",
    states: 25617,
    tlaTs: 1.006,
    tlc: 29.95,
    others: [1.23, 1.196, 1.379, 1.854],
  },
  { name: "Commit", states: 282251, tlaTs: 0.251, tlc: 5.46, others: [0.287, 0.715, 0.204, 0.087] },
  {
    name: "MCbtree",
    states: 374727,
    tlaTs: 1.673,
    tlc: 32.085,
    others: [0.625, 1.836, 2.921, 33.81],
  },
  {
    name: "EWD840",
    states: 172286,
    tlaTs: 2.087,
    tlc: 38.581,
    others: [7.904, 2.241, 1.451, undefined],
  },
  {
    name: "GameOfLife",
    states: 65536,
    tlaTs: 0.557,
    tlc: 8.498,
    others: [0.604, 2.446, 0.123, 0.035],
  },
  {
    name: "Philosophers",
    states: 128889,
    tlaTs: 0.184,
    tlc: 1.377,
    others: [0.113, 0.144, 0.077, 0.035],
  },
  {
    name: "MCLamportMutex",
    states: 724274,
    tlaTs: 1.842,
    tlc: 11.367,
    others: [2.399, 2.975, 0.76, 1.093],
  },
  {
    name: "MCBakery",
    states: 655200,
    tlaTs: 1.685,
    tlc: 7.241,
    others: [1.054, 1.384, 0.386, 20.563],
  },
  { name: "Queue", states: 44044, tlaTs: 0.142, tlc: 0.466, others: [0.031, 0.032, 0.039, 0.017] },
  {
    name: "PaxosCommit",
    states: 1321761,
    tlaTs: 10.232,
    tlc: undefined,
    others: [10.534, 12.387, 2.202, 0.869],
  },
];
const OTHERS = ["EveryState", "Manyan", "tlx", "warpspec"];
const OTHER_MARKS = [
  `<circle r="3"/>`,
  `<path d="M0 -4L4 0L0 4L-4 0z"/>`,
  `<path d="M0 -3.8L3.8 2.9H-3.8z"/>`,
  `<path d="M-2.7 -2.7h5.4v5.4h-5.4z"/>`,
];
const BENCHMARK_TOP = 60;
const BENCHMARK_ROW = 18;
const BENCHMARK_HEIGHT = 262;

const getX = (seconds: number) => 116 + (Math.log10(seconds) + 2) * 93;
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0);
const speedup =
  sum(BENCHMARKS.map((benchmark) => benchmark.tlc ?? TLC_LIMIT)) /
  sum(BENCHMARKS.map((benchmark) => benchmark.tlaTs));

const getOther = (index: number, posX: number, posY: number) =>
  `<g transform="translate(${posX} ${posY})" fill="white" stroke="${COLORS.muted}" stroke-width="1">${OTHER_MARKS[index]}</g>`;
const getTlaTsDot = (posX: number, posY: number) =>
  `<circle cx="${posX}" cy="${posY}" r="5.5" fill="${COLORS.ink}" stroke="white" stroke-width="1.5"/>`;
const getTlcDot = (posX: number, posY: number) =>
  `<circle cx="${posX}" cy="${posY}" r="4.7" fill="white" stroke="${COLORS.ink}" stroke-width="1.8"/>`;

const axisBottom = BENCHMARK_TOP + (BENCHMARKS.length - 1) * BENCHMARK_ROW + 11;

export const benchmarks: Figure = {
  height: BENCHMARK_HEIGHT,
  html: getSvg(BENCHMARK_HEIGHT, [
    `<defs><linearGradient id="gap"><stop offset="0" stop-color="#bdbdbd"/><stop offset="1" stop-color="#efefef"/></linearGradient></defs>`,
    getText(1, 15, `Over ${Math.floor(speedup)}× faster`, { style: "title" }),
    getText(117, 15, `than TLC on ${BENCHMARKS.length} models in total`, { style: "muted" }),
    getTlaTsDot(7, 35),
    getText(18, 39, "TLA-ts", { style: "strong" }),
    getTlcDot(77, 35),
    getText(88, 39, "TLC"),
    ...OTHERS.flatMap((name, index) => [
      getOther(index, [128, 214, 284, 325][index], 35),
      getText([137, 223, 293, 333][index], 39, name, { style: "muted" }),
    ]),
    getText(548, 39, "States", { style: "muted", anchor: "end" }),
    getText(619, 39, "Speedup", { style: "muted", anchor: "end" }),
    ...["0.01", "0.1", "1", "10", "100"].flatMap((tick) => [
      `<path d="M${getX(Number(tick))} ${BENCHMARK_TOP - 11}V${axisBottom}" stroke="#e6e6e6"/>`,
      getText(getX(Number(tick)), axisBottom + 15, `${tick} s`, {
        style: "muted",
        anchor: "middle",
      }),
    ]),
    ...BENCHMARKS.flatMap((benchmark, index) => {
      const posY = BENCHMARK_TOP + index * BENCHMARK_ROW;
      const start = getX(benchmark.tlaTs);
      return [
        getText(1, posY + 4, benchmark.name),
        ...(benchmark.tlc === undefined
          ? []
          : [
              `<rect x="${start}" y="${posY - 3}" width="${getX(benchmark.tlc) - start}" height="6" fill="url(#gap)"/>`,
              getTlcDot(getX(benchmark.tlc), posY),
            ]),
        getTlaTsDot(start, posY),
        ...benchmark.others.map((seconds, other) =>
          seconds === undefined ? "" : getOther(other, getX(seconds), posY),
        ),
        getText(548, posY + 4, benchmark.states.toLocaleString("en-US"), {
          style: "muted",
          anchor: "end",
        }),
        benchmark.tlc === undefined
          ? getText(619, posY + 4, `over ${Math.floor(TLC_LIMIT / benchmark.tlaTs)}×`, {
              style: "strong",
              anchor: "end",
            })
          : getText(619, posY + 4, `${(benchmark.tlc / benchmark.tlaTs).toFixed(1)}×`, {
              style: "strong",
              anchor: "end",
            }),
      ];
    }),
  ]),
};

const generated = readFileSync(join(import.meta.dirname, "../generated.tex"), "utf8");
const getCount = (name: string) => {
  const found = generated.match(new RegExp(`\\\\num${name}\\}\\{(\\d+)\\}`));
  if (found === null) throw new Error(`generated.tex has no \\num${name}`);
  return Number(found[1]);
};

interface Outcomes {
  accepted: number;
  rejected: number;
  refused: number;
  undecided: number;
}

const OUTCOMES = [
  { key: "accepted", name: "Passes or is proved", fill: COLORS.ink, text: "white" },
  { key: "rejected", name: "Violation or unproved", fill: "#f0888c", text: COLORS.ink },
  { key: "refused", name: "Refused", fill: "url(#hatch)", text: COLORS.ink },
  { key: "undecided", name: "No verdict", fill: "#e2e2e2", text: COLORS.ink },
] as const;
const PROOF_HEIGHT = 134;
const PIXELS_PER_FAULT = 0.8;
const LEAST_LABELED = 20;

const getPanel = (posX: number, title: string, detail: string, rows: Outcomes[]) => [
  getText(posX, 13, title, { style: "title" }),
  getText(posX + 232, 13, detail, { style: "muted", anchor: "end" }),
  ...rows.flatMap((row, index) => {
    const posY = 25 + index * 26;
    let start = posX;
    const bars = OUTCOMES.flatMap((outcome) => {
      const count = row[outcome.key];
      if (count === 0) return [];
      const width = count * PIXELS_PER_FAULT;
      const left = start;
      start += width;
      return [
        `<rect x="${left}" y="${posY}" width="${Math.max(width - 1, 0.8)}" height="19" rx="${width > 8 ? 3 : 0}" fill="${outcome.fill}"/>`,
        count >= LEAST_LABELED
          ? getText(left + width / 2, posY + 14, `${count}`, {
              anchor: "middle",
              fill: outcome.text,
            })
          : "",
      ];
    });
    return [
      ...bars,
      getText(start + 6, posY + 14, `${sum(Object.values(row))}`, { style: "muted" }),
    ];
  }),
];

const failing = getCount("ExploredFailing");
const undecided = getCount("ExploredUndecided");

export const proofs: Figure = {
  height: PROOF_HEIGHT,
  html: getSvg(PROOF_HEIGHT, [
    `<defs><pattern id="hatch" width="5" height="5" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="5" height="5" fill="#f2f2f2"/><rect width="1.4" height="5" fill="#a8a8a8"/></pattern></defs>`,
    getText(1, 13, "In Node.js", { style: "muted" }),
    ...["Violation", "No violation", "No verdict"].map((name, index) =>
      getText(1, 39 + index * 26, name),
    ),
    ...getPanel(88, "Model checker", `${getCount("Faults")} faults`, [
      {
        accepted: 0,
        rejected: getCount("Failing"),
        refused: 0,
        undecided: failing - getCount("Failing"),
      },
      { accepted: getCount("Passing"), rejected: 0, refused: 0, undecided: 0 },
      {
        accepted: 0,
        rejected: undecided - getCount("Neither"),
        refused: 0,
        undecided: getCount("Neither"),
      },
    ]),
    ...getPanel(370, "Proofs", `${getCount("ProofFaults")} faults`, [
      {
        accepted: getCount("ProofUnsound"),
        rejected: getCount("ProofFailed"),
        refused: getCount("ProofRefused"),
        undecided: getCount("ProofTimeouts"),
      },
      {
        accepted: getCount("ProofAccepted"),
        rejected: getCount("ProofRightFailed"),
        refused: getCount("ProofRightRefused"),
        undecided: getCount("ProofRightTimeouts"),
      },
      {
        accepted: getCount("ProofUndecidedAccepted"),
        rejected: getCount("ProofUndecidedFailed"),
        refused: getCount("ProofUndecidedRefused"),
        undecided: getCount("ProofUndecidedTimeouts"),
      },
    ]),
    ...OUTCOMES.flatMap((outcome, index) => {
      const posX = [88, 232, 385, 463][index];
      return [
        getBox(posX, 115, 11, 11, { radius: 3, fill: outcome.fill, stroke: "none" }),
        getText(posX + 17, 125, outcome.name, { style: "muted" }),
      ];
    }),
  ]),
};
