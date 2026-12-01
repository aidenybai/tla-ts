import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
  "--background: #111110; --foreground: #eeeeec; --card: #191918; --border: rgb(238 238 236 / 0.113); --input: #3b3a37; --faint: #8a8982; --destructive: oklch(70.4% 0.191 22.216); --success: #85e89d; color-scheme: dark;";
const STYLE = `
:root { --background: #fdfdfc; --foreground: #21201c; --card: #fff; --border: rgb(33 32 28 / 0.094); --input: #dad9d6; --faint: #74746e; --destructive: oklch(57.7% 0.245 27.325); --success: #22863a; --sans: "Allo", ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; --mono: "Geist Mono Variable", "Geist Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${DARK} } }
:root[data-theme="dark"] { ${DARK} }
body { margin: 0; padding: 16px; background: var(--background); color: var(--faint); font: 14px/20px var(--sans); }
main { display: grid; gap: 24px; }
section { display: grid; gap: 8px; }
h1, h2 { margin: 0; color: var(--foreground); font: 500 14px/20px var(--sans); }
header { display: flex; justify-content: space-between; gap: 12px; }
.verdict { margin: 0; color: var(--success); }
.verdict.failed { color: var(--destructive); }
.scroller { overflow-x: auto; padding-bottom: 8px; }
ol { position: relative; margin: -24px 0 0; padding: 0; list-style: none; font-size: 12px; line-height: 16px; }
li { position: relative; display: flex; flex-direction: column; align-items: flex-start; height: 46px; }
li.dim > .link, li.dim > .box { opacity: 0.5; }
.rail, .elbow, .tail { position: absolute; border: 0 solid var(--input); }
.rail { top: 0; bottom: 0; border-left-width: 1px; }
.elbow { top: 0; height: 35px; border-left-width: 1px; border-bottom-width: 1px; }
.elbow.last { border-bottom-left-radius: 6px; }
.tail { top: 35px; bottom: 0; border-left-width: 1px; }
.link { display: flex; flex-shrink: 0; align-items: stretch; gap: 10px; height: 24px; }
.link .arrow { display: flex; flex-direction: column; align-items: center; margin-left: 12px; }
.link .arrow::before { content: ""; flex: 1; width: 1px; background: var(--input); }
.link .arrow::after { content: ""; border: solid transparent; border-width: 5px 3.5px 0; border-top-color: var(--input); }
.link .label { align-self: center; white-space: nowrap; }
.box { position: relative; padding: 2px 8px; border: 1px solid var(--border); border-radius: 6px; background: var(--card); color: var(--foreground); font-family: var(--mono); white-space: nowrap; }
.box.breaks { border-color: transparent; background: color-mix(in oklab, var(--destructive) 15%, transparent); color: var(--destructive); }
.box.may-break { border-color: var(--destructive); }
.box.again { border-style: dashed; background: none; color: var(--faint); }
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

interface Row {
  key: string;
  label: string;
  isAgain: boolean;
  depth: number;
  link: "root" | "chain" | "branch";
  rails: number[];
  hasNextSibling: boolean;
  isOnBugPath: boolean;
}

const INDENT_PX = 20;
const RAIL_PX = 4;
const outgoing = Map.groupBy(arrows.keys(), (key) => key.split(" --> ")[0]);
const starts = [...members].flatMap((member) =>
  member[1].some((state) => state.isStart) ? [chartIds.get(member[0]) ?? ""] : [],
);
const finders = new Map(starts.map((id) => [id, ""]));
const queue = [...starts];
for (let index = 0; index < queue.length; index++) {
  for (const key of outgoing.get(queue[index]) ?? []) {
    const target = key.split(" --> ")[1];
    if (finders.has(target)) continue;
    finders.set(target, queue[index]);
    queue.push(target);
  }
}
const rows: Row[] = [];
const pending: Row[] = starts
  .map((id): Row => ({
    key: ` --> ${id}`,
    label: "",
    isAgain: false,
    depth: 0,
    link: "root",
    rails: [],
    hasNextSibling: false,
    isOnBugPath: bugPathIds.has(id),
  }))
  .toReversed();
for (let row = pending.pop(); row !== undefined; row = pending.pop()) {
  rows.push(row);
  if (row.isAgain) continue;
  const current = row;
  const id = current.key.split(" --> ")[1];
  const children = outgoing.get(id) ?? [];
  const rails =
    current.link === "branch" && current.hasNextSibling
      ? [...current.rails, current.depth - 1]
      : current.rails;
  pending.push(
    ...children
      .map((key, index): Row => ({
        key,
        label: [...(arrows.get(key) ?? [])].join(", "),
        isAgain: finders.get(key.split(" --> ")[1]) !== id,
        depth: children.length === 1 ? current.depth : current.depth + 1,
        link: children.length === 1 ? "chain" : "branch",
        rails,
        hasNextSibling: index < children.length - 1,
        isOnBugPath: bugSteps.has(key),
      }))
      .toReversed(),
  );
}

const keysById = new Map([...chartIds].map((entry) => [entry[1], entry[0]]));
const escapeHtml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Geist+Mono&display=swap">
<style>${STYLE}</style>
<main>
<section>
<h1>${escapeHtml(title)}</h1>
${
  bugPaths.length === 0
    ? '<p class="verdict">✓ No error found</p>'
    : bugPaths
        .map(
          (trace) => `<p class="verdict failed">✕ Invariant ${escapeHtml(trace.rule)} violated</p>`,
        )
        .join("\n")
}
</section>
<section>
<header><h2>States</h2><span>${members.size}</span></header>
<div class="scroller">
<ol>
${rows
  .map((row) => {
    const id = row.key.split(" --> ")[1];
    const key = keysById.get(id) ?? "";
    const found = members.get(key) ?? [];
    const breaking = found.filter((state) => brokenRules.has(state.id)).length;
    const name: string[] = JSON.parse(key);
    const left = (row.depth - 1) * INDENT_PX + RAIL_PX;
    return `<li class="${bugPaths.length > 0 && !row.isOnBugPath ? "dim" : ""}" style="padding-left:${row.depth * INDENT_PX}px">${row.rails
      .map((depth) => `<span class="rail" style="left:${depth * INDENT_PX + RAIL_PX}px"></span>`)
      .join("")}${
      row.link === "branch"
        ? `<span class="elbow${row.hasNextSibling ? "" : " last"}" style="left:${left}px;width:${INDENT_PX - RAIL_PX}px"></span>${row.hasNextSibling ? `<span class="tail" style="left:${left}px"></span>` : ""}`
        : ""
    }<span class="link">${row.link === "chain" ? '<span class="arrow"></span>' : ""}<span class="label">${escapeHtml(row.label)}</span></span><span class="box${row.isAgain ? " again" : breaking === 0 ? "" : breaking === found.length ? " breaks" : " may-break"}" title="${escapeHtml(found.map((state) => state.text).join("\n"))}">${row.isAgain ? "↩ " : ""}${escapeHtml(name.join(" / "))}</span></li>`;
  })
  .join("\n")}
</ol>
</div>
</section>
</main>
</html>
`;
writeFileSync(join(outPath, "chart.html"), html);
console.log(join(outPath, "chart.html"));
