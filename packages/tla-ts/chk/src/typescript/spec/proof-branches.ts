import type { Decision } from "./proof-symbols";

/** The steps of one path at level 2, which name its decisions with getDecisionLabel. */
export interface Branch {
  decisions: readonly Decision[];
  lines: readonly string[];
  /** The line from which the steps use each decision. */
  forks: readonly number[];
}

interface Level {
  /** The number of the first step at the level. */
  first: number;
  level: number;
}

interface Position {
  line: number;
  levels: readonly Level[];
  /** The label of the case of each decision that the steps are under. */
  cases: readonly string[];
}

const LABEL = /(?<!<)<(\d+)>(\d*)/g;
const STEP = /^<2>(\d+)\./;

const getStepNumber = (branch: Branch, line: number) => {
  for (let index = line; index < branch.lines.length; index++) {
    const found = STEP.exec(branch.lines[index]);
    if (found !== null) return Number(found[1]);
  }
  return 1;
};

const writeLine = (line: string, position: Position) => {
  const depth = position.levels.length;
  const indent = "  ".repeat(depth - 1);
  return (
    indent +
    line.replace(LABEL, (_label: string, level: string, step: string) => {
      if (level === "0") return position.cases[Number(step) - 1];
      if (level === "1") return `<1>${step}`;
      if (level !== "2" || step === "") return `<${Number(level) + depth - 1}>${step}`;
      const number = Number(step);
      return `<${position.levels.findLast((entry) => entry.first <= number)?.level}>${step}`;
    })
  );
};

const findFork = (branches: readonly Branch[], start: number, limit: number) => {
  const first = branches[0].lines;
  let fork = start;
  for (let line = start; line <= limit; line++) {
    if (line === limit || first[line].startsWith("<")) fork = line;
    if (branches.some((branch) => branch.lines[line] !== first[line])) return fork;
  }
  return fork;
};

const writeFrom = (branches: readonly Branch[], position: Position): string[] => {
  const first = branches[0];
  if (branches.length === 1) {
    return first.lines.slice(position.line).map((line) => writeLine(line, position));
  }
  const index = position.cases.length;
  const fork = findFork(
    branches,
    position.line,
    Math.min(...branches.map((branch) => branch.forks[index])),
  );
  const level = position.levels.length + 1;
  const step = getStepNumber(first, fork);
  const labels = [`<${level}>${step}`, `<${level}>${step + 1}`];
  const indent = "  ".repeat(level - 2);
  const text = first.decisions[index].text;
  return [
    ...first.lines.slice(position.line, fork).map((line) => writeLine(line, position)),
    ...[true, false].flatMap((value, side) => [
      `${indent}${labels[side]}. CASE ${value ? "" : "~"}(${text})`,
      ...writeFrom(
        branches.filter((branch) => branch.decisions[index].value === value),
        {
          line: fork,
          levels: [...position.levels, { first: step, level: level + 1 }],
          cases: [...position.cases, labels[side]],
        },
      ),
    ]),
    `${indent}<${level}> QED BY JsSMT, ${labels.join(", ")}, <1>0`,
  ];
};

/** The steps of all the paths of an evaluation from level 2, which state what paths share before the case that parts them. */
export const writeBranches = (branches: readonly Branch[]) =>
  writeFrom(branches, { line: 0, levels: [{ first: 0, level: 2 }], cases: [] });
