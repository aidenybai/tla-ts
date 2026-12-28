import "#fixed-host";
import { braceExpand, Minimatch, minimatch, type MinimatchOptions } from "minimatch";

const BRACES: readonly (readonly [pattern: string, paths: readonly string[]])[] = [
  ["a{1..100}.js", ["a100.js", "a07.js"]],
  ["{a,b}/{1..4}/*(x)", ["a/3/xx", "b/4/", "b/5/x", "a/0/x"]],
  ["*({1..100})", ["510", ""]],
  ["[{1..100}]", ["1"]],
  ["@({1..100}|a)", ["7"]],
  ["{x,y,z}/a.js", ["x/a.js", "z/a.js", "w/a.js"]],
  [
    "src/{*.js,*.ts,a|b,?(,[c,\\\\d}",
    ["src/a.js", "src/a.ts", "src/a|b", "src/?(", "src/[c", "src/d"],
  ],
  ["{a,b}/{**,c}/d", ["a/x/d", "b/c/d", "b/d", "c/d"]],
  ["{a,a/b,a/b/c}", ["a", "a/b", "a/b/c", "b"]],
  ["\ue000{1..100}", ["\ue0007"]],
  ["*(\\x|{1..100})", ["x5", "x"]],
  ["{a,?(),[c,b),(|c,\\d,e|f}/z", ["a/z", "?()/z", "d/z", "e|f/z", "e/z"]],
  ["{a\\/b,c}/{1..100}", ["c/7"]],
];

const areExpansionsKept = (options: MinimatchOptions) =>
  BRACES.every((row) =>
    row[1].every(
      (path) =>
        minimatch(path, row[0], options) ===
        braceExpand(row[0]).some((pattern) =>
          new Minimatch(pattern, { ...options, nobrace: true }).match(path),
        ),
    ),
  );

const areBracesRight = () =>
  areExpansionsKept({}) && areExpansionsKept({ dot: true, optimizationLevel: 2 });

const forgetPath = () => minimatch("x/y", "x/?");

let runCount = 0;
let isBraceRight = areBracesRight();
forgetPath();

export const expandBraces = () => {
  if (runCount === 2) return;
  isBraceRight = areBracesRight();
  runCount += 1;
  forgetPath();
};

export const isBraceKept = () => isBraceRight;

export const isRunCountBounded = () => runCount <= 2;
