import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

type Value = string | number | boolean | Value[] | { [key: string]: Value };
type Variables = Record<string, Value>;

interface View {
  title?: string;
  colors?: Record<string, string>;
  state?: (variables: Variables) => string | string[];
  step?: (action: string, before: Variables, after: Variables) => string | null;
  group?: (variables: Variables) => string;
}

interface ModelState {
  id: string;
  text: string;
  variables: Variables;
  isStart: boolean;
}

interface ModelStep {
  fromId: string;
  toId: string;
  action: string;
}

interface Trace {
  rule: string;
  texts: string[];
}

const COLORS: Record<string, string> = {
  blue: "#c3e0ff",
  orange: "#f0d3bf",
  purple: "#e3d5ff",
  yellow: "#f0dcbf",
  teal: "#bfe3df",
  tan: "#e5d9ce",
  pink: "#ffcbe6",
};
const DARK =
  "--pele-bg: #111110; --pele-fg: #eeeeec; --pele-muted: #8a8982; --pele-line: #6f6d66; --pele-surface: #191918; --pele-border: #3b3a37; --red: #ff6463; --tint: 22%; --edge: 25%;";
const getStyle = (bugEdges: number[]) => `
.pele { --pele-bg: #fdfdfc; --pele-fg: #21201c; --pele-muted: #74746e; --pele-line: #a3a199; --pele-surface: #fff; --pele-border: #dad9d6; --red: #d92d3a; --tint: 30%; --edge: 70%; --pele-font: "Geist Mono Variable", "Geist Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; --pele-title-weight: 400; background: var(--pele-bg); }
@media (prefers-color-scheme: dark) { .pele { ${DARK} } }
[data-theme="dark"] .pele { ${DARK} }
[data-theme="light"] .pele { --pele-bg: #fdfdfc; --pele-fg: #21201c; --pele-muted: #74746e; --pele-line: #a3a199; --pele-surface: #fff; --pele-border: #dad9d6; --red: #d92d3a; --tint: 30%; --edge: 70%; }
.pele .pele-title { font-size: 15px; }
.pele .pele-node text { font-size: 12.5px; fill: var(--pele-fg) !important; }
.pele .pele-node rect { fill: var(--pele-surface) !important; stroke: var(--pele-border) !important; stroke-width: 1px !important; rx: 8px; filter: drop-shadow(0 1px 1.5px rgb(0 0 0 / 0.07)); }
${Object.entries(COLORS)
  .map(
    (color) =>
      `.pele .${color[0]} rect { fill: color-mix(in oklab, ${color[1]} var(--tint), var(--pele-surface)) !important; stroke: color-mix(in oklab, ${color[1]} var(--edge), var(--pele-line)) !important; }`,
  )
  .join("\n")}
.pele .bugPath rect { stroke: var(--red) !important; stroke-width: 1.5px !important; }
.pele .mayBreak rect { stroke: #e8730c !important; stroke-width: 1.5px !important; }
.pele .breaks rect { fill: color-mix(in oklab, var(--red) 14%, var(--pele-surface)) !important; stroke: var(--red) !important; stroke-width: 1.5px !important; }
.pele .breaks text { fill: var(--red) !important; }
.pele .pele-edge path { stroke-width: 1.25px; }
.pele .pele-edge-labels { font-size: 11.5px; fill: var(--pele-muted); }
${bugEdges
  .map(
    (edge) =>
      `.pele .pele-edge[data-id="edge${edge}"] path { stroke: var(--red); } .pele .pele-edge[data-id="edge${edge}"] .pele-marker { fill: var(--red); } .pele .pele-edge-label[data-id="edge${edge}"] { fill: var(--red); }`,
  )
  .join("\n")}
`;
const STEP = /^(-?\d+) -> (-?\d+) \[label="((?:[^"\\]|\\.)*)"/;
const STATE = /^(-?\d+) \[label="((?:[^"\\]|\\.)*)"(.*)$/;
const VIOLATION = /^Error: (?:Invariant (\S+) is violated|Deadlock reached)\.$/;
const TOKEN = /\s*(<<|>>|\|->|:>|@@|[[\]{}(),]|"(?:[^"\\]|\\.)*"|[^\s[\]{}(),<>|:@"]+)/y;

const getText = (label: string) => label.replaceAll("\\n", "\n").replaceAll(/\\(.)/g, "$1");

const getAssignments = (lines: string) =>
  lines
    .trim()
    .split("\n")
    .map((line) => line.replace(/^\/\\ /, ""));

// Reads a TLA+ value as TLC prints it: a tuple and a set become arrays, a record and a function become objects.
const readValue = (text: string): Value => {
  const tokens = [...text.matchAll(new RegExp(TOKEN.source, "g"))].map((match) => match[1]);
  let position = 0;
  const readList = (close: string): Value[] => {
    const items: Value[] = [];
    while (tokens[position] !== close && position < tokens.length) {
      items.push(read());
      if (tokens[position] === ",") position++;
    }
    position++;
    return items;
  };
  const readPairs = (close: string, arrow: string, separator: string) => {
    const pairs: Record<string, Value> = {};
    while (tokens[position] !== close && position < tokens.length) {
      const key = read();
      if (tokens[position] === arrow) position++;
      pairs[String(key)] = read();
      if (tokens[position] === separator) position++;
    }
    position++;
    return pairs;
  };
  const read = (): Value => {
    const token = tokens[position++] ?? "";
    if (token === "<<") return readList(">>");
    if (token === "{") return readList("}");
    if (token === "[") return readPairs("]", "|->", ",");
    if (token === "(") return readPairs(")", ":>", "@@");
    if (token === "TRUE" || token === "FALSE") return token === "TRUE";
    if (token.startsWith('"')) return getText(token.slice(1, -1));
    return /^-?\d+$/.test(token) ? Number(token) : token;
  };
  return read();
};

const escapeLabel = (label: string) => label.replaceAll('"', "'").replaceAll(/\s+/g, " ");

const options = parseArgs({
  allowPositionals: true,
  options: { view: { type: "string" }, out: { type: "string" } },
});
const specPath = options.positionals.at(0);
if (specPath === undefined) {
  throw new Error("Usage: state-diagram.ts <spec.ts|Spec.tla> [--view view.ts] [--out directory]");
}
const view: View =
  options.values.view === undefined
    ? {}
    : await import(pathToFileURL(resolve(options.values.view)).href);

const directory = mkdtempSync(join(tmpdir(), "state-diagram-"));
const run = spawnSync(
  "npx",
  [
    "tla-ts",
    resolve(specPath),
    "-noTE",
    "-deadlock",
    "-continue",
    "-dump",
    "dot,actionlabels",
    join(directory, "graph.dot"),
  ],
  { encoding: "utf8", maxBuffer: 1 << 30 },
);
if (run.error) throw run.error;
const graph = readFileSync(join(directory, "graph.dot"), "utf8");
rmSync(directory, { recursive: true });

const states = new Map<string, ModelState>();
const steps: ModelStep[] = [];
for (const line of graph.split("\n")) {
  const step = STEP.exec(line);
  if (step && step[1] !== step[2]) {
    steps.push({ fromId: step[1], toId: step[2], action: getText(step[3]).replace(/\(.*$/, "") });
  }
  const state = step ? null : STATE.exec(line);
  if (!state) continue;
  const assignments = getAssignments(getText(state[2]));
  states.set(state[1], {
    id: state[1],
    text: assignments.join(", "),
    variables: Object.fromEntries(
      assignments.map((assignment) => {
        const [name, ...value] = assignment.split(" = ");
        return [name, readValue(value.join(" = "))];
      }),
    ),
    isStart: state[3].includes("style = filled"),
  });
}

const traces: Trace[] = [];
const blocks = run.stdout.split(/\n(?=Error: (?:Invariant \S+ is violated|Deadlock reached)\.)/);
for (const block of blocks) {
  const violation = VIOLATION.exec(block.split("\n")[0]);
  if (!violation) continue;
  traces.push({
    rule: violation[1] ?? "Deadlock",
    texts: [...block.matchAll(/^State \d+: .*\n((?:.+\n)+)/gm)].map((match) =>
      getAssignments(match[1]).join(", "),
    ),
  });
}

const idsByText = new Map([...states.values()].map((state) => [state.text, state.id]));
const brokenRules = new Map<string, Set<string>>();
for (const trace of traces) {
  const id = idsByText.get(trace.texts.at(-1) ?? "") ?? "";
  brokenRules.set(id, (brokenRules.get(id) ?? new Set()).add(trace.rule));
}
const bugPaths = [...Map.groupBy(traces, (trace) => trace.rule).values()].map((found) => found[0]);

const getPath = (state: ModelState) => [view.state?.(state.variables) ?? state.text].flat();
const paths = new Map([...states.values()].map((state) => [state.id, getPath(state)]));
const getKey = (id: string) => JSON.stringify(paths.get(id));
const members = Map.groupBy(states.values(), (state) => getKey(state.id));
const chartIds = new Map([...members.keys()].map((key, index) => [key, `s${index}`]));
const getChartId = (id: string) => chartIds.get(getKey(id)) ?? "";

const arrows = new Map<string, Set<string>>();
const hidden = new Set<string>();
for (const step of steps) {
  const from = states.get(step.fromId);
  const target = states.get(step.toId);
  if (from === undefined || target === undefined) continue;
  if (getKey(from.id) === getKey(target.id)) continue;
  const label = view.step ? view.step(step.action, from.variables, target.variables) : step.action;
  if (label === null) {
    hidden.add(step.action);
    continue;
  }
  const key = `${getChartId(from.id)} --> ${getChartId(target.id)}`;
  arrows.set(key, (arrows.get(key) ?? new Set()).add(label));
}

const bugPathIds = new Set(
  bugPaths.flatMap((trace) => trace.texts.map((text) => getChartId(idsByText.get(text) ?? ""))),
);
const lines = ["stateDiagram-v2", "  direction TB"];
const classes: string[] = [];
const usedColors = new Set<string>();
const openParents: string[] = [];
const sorted = [...members].toSorted((first, second) => first[0].localeCompare(second[0]));
for (const [key, found] of members) {
  const id = chartIds.get(key) ?? "";
  const breaking = found.filter((state) => brokenRules.has(state.id));
  const groups = new Set(found.map((state) => view.group?.(state.variables)));
  const color = view.colors?.[[...groups].at(0) ?? ""];
  if (groups.size === 1 && color !== undefined && COLORS[color] !== undefined) {
    usedColors.add(color);
    classes.push(`  class ${id} ${color}`);
  }
  if (breaking.length > 0) {
    classes.push(`  class ${id} ${breaking.length === found.length ? "breaks" : "mayBreak"}`);
  } else if (bugPathIds.has(id)) classes.push(`  class ${id} bugPath`);
  if (found.some((state) => state.isStart)) lines.push(`  [*] --> ${id}`);
}
const declarations: string[] = [];
for (const [key] of sorted) {
  const path: string[] = JSON.parse(key);
  const parents = path.slice(0, -1);
  while (openParents.some((parent, index) => parents[index] !== parent)) {
    openParents.pop();
    declarations.push(`${"  ".repeat(openParents.length + 1)}}`);
  }
  for (const parent of parents.slice(openParents.length)) {
    declarations.push(
      `${"  ".repeat(openParents.length + 1)}state "${escapeLabel(parent)}" as p${declarations.length} {`,
    );
    openParents.push(parent);
  }
  declarations.push(
    `${"  ".repeat(openParents.length + 1)}state "${escapeLabel(path.at(-1) ?? "")}" as ${chartIds.get(key)}`,
  );
}
while (openParents.length > 0) {
  openParents.pop();
  declarations.push(`${"  ".repeat(openParents.length + 1)}}`);
}

const title = view.title ?? basename(specPath);
const chart = [
  "---",
  `title: ${title}`,
  "---",
  lines[0],
  lines[1],
  ...[...usedColors].map((color) => `  classDef ${color} fill:${COLORS[color]},color:#1c1c1c`),
  "  classDef breaks fill:#ffecee,stroke:#e72e3b,stroke-width:2.5px,color:#cd2834",
  "  classDef mayBreak fill:#fff3e6,stroke:#e8730c,stroke-width:2.5px,color:#b85a06",
  "  classDef bugPath stroke:#e72e3b,stroke-width:2.5px",
  ...declarations,
  ...lines.slice(2),
  ...[...arrows].map((arrow) => `  ${arrow[0]}: ${escapeLabel([...arrow[1]].join(", "))}`),
  ...classes,
  "",
].join("\n");

const getLabel = (text: string) =>
  getPath(
    states.get(idsByText.get(text) ?? "") ?? { id: "", text, variables: {}, isStart: false },
  ).join(" / ");
const report = [
  `# ${title}`,
  "",
  traces.length === 0
    ? "No rule breaks."
    : `${bugPaths.length} ${bugPaths.length === 1 ? "rule breaks" : "rules break"}: ${bugPaths.map((trace) => trace.rule).join(", ")}.`,
  "",
  `${states.size} model states, drawn as ${members.size} chart states and ${arrows.size} arrows.`,
  ...bugPaths.flatMap((trace) => [
    "",
    `## ${trace.rule}`,
    "",
    ...trace.texts.map((text, index) => `${index + 1}. ${getLabel(text)} (${text})`),
  ]),
  ...(hidden.size > 0
    ? ["", "## Hidden steps", "", ...[...hidden].map((action) => `- ${action}`)]
    : []),
  "",
].join("\n");

const startCount = lines.length - 2;
const bugSteps = new Set(
  bugPaths.flatMap((trace) =>
    trace.texts
      .slice(1)
      .map(
        (text, index) =>
          `${getChartId(idsByText.get(trace.texts[index]) ?? "")} --> ${getChartId(idsByText.get(text) ?? "")}`,
      ),
  ),
);
const outPath = resolve(options.values.out ?? "state-diagram");
mkdirSync(outPath, { recursive: true });
writeFileSync(join(outPath, "chart.mmd"), chart);
writeFileSync(join(outPath, "report.md"), report);
console.log(report);
console.log(join(outPath, "chart.mmd"));
const pelePath = [outPath, process.cwd()].flatMap((folder) => {
  try {
    return [createRequire(join(folder, "state-diagram")).resolve("pele")];
  } catch {
    return [];
  }
})[0];
if (pelePath !== undefined) {
  const pele: typeof import("pele") = await import(pathToFileURL(pelePath).href);
  const drawn = pele.render(chart, { limit: 1_000_000, outputLimit: 8_000_000, maxEdges: 10_000 });
  const bugEdges = [...arrows.keys()].flatMap((key, index) =>
    bugSteps.has(key) ? [startCount + index] : [],
  );
  writeFileSync(
    join(outPath, "chart.svg"),
    drawn.svg.replace(/(<svg[^>]*>)/, `$1<style>${getStyle(bugEdges)}</style>`),
  );
  console.log(join(outPath, "chart.svg"));
}
