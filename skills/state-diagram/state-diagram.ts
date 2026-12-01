import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
// eslint-disable-next-line import/extensions
import { getLayout } from "./layout.ts";
// eslint-disable-next-line import/extensions
import { startViewer, type ViewerData } from "./viewer.ts";

type View = (variables: Record<string, string>) => string;

interface GraphState {
  id: string;
  text: string;
  variables: Record<string, string>;
  isStart: boolean;
}

interface GraphStep {
  fromId: string;
  toId: string;
  action: string;
}

const ROW_GAP_PX = 136;
const NODE_GAP_PX = 168;
const STEP = /^(-?\d+) -> (-?\d+) \[label="((?:[^"\\]|\\.)*)"/;
const STATE = /^(-?\d+) \[label="((?:[^"\\]|\\.)*)"(.*)$/;
const TRACE_STATE = /^State \d+: .*\n((?:.+\n)+)/gm;
const DARK =
  "--background: #111110; --foreground: #eeeeec; --tray: #111110; --card: #191918; --line: #3b3a37; --edge: #6f6d66; --faint: #8a8982; --prose: #cdccc8; --destructive: oklch(70.4% 0.191 22.216); --success: #4cc38a; --shadow: 0 0 0 1px rgb(255 255 255 / 0.08); color-scheme: dark;";
const STYLE = `
:root { --background: #fdfdfc; --foreground: #21201c; --tray: #f8f8f6; --card: #fff; --line: #dad9d6; --edge: #a3a199; --faint: #74746e; --prose: #42413e; --destructive: oklch(57.7% 0.245 27.325); --success: #2b8a4a; --shadow: 0 0 0 1px rgb(0 0 0 / 0.06), 0 1px 2px -1px rgb(0 0 0 / 0.06), 0 2px 4px rgb(0 0 0 / 0.04); --mono: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
@media (prefers-color-scheme: dark) { :root:not([data-theme="light"]) { ${DARK} } }
:root[data-theme="dark"] { ${DARK} }
html, body { height: 100%; }
body { margin: 0; background: var(--background); color: var(--prose); font: 14px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
.canvas { position: relative; height: 100%; min-height: 360px; overflow: hidden; cursor: grab; touch-action: none; user-select: none; }
.canvas:active { cursor: grabbing; }
header { position: absolute; top: 20px; left: max(16px, env(safe-area-inset-left, 0px)); right: max(16px, env(safe-area-inset-right, 0px)); z-index: 2; pointer-events: none; }
h1 { margin: 0; color: var(--foreground); font: 400 16px/1.4 var(--mono); }
p { margin: 2px 0 0; color: var(--faint); }
.verdict { color: var(--success); }
.verdict.failed { color: var(--destructive); }
.world { position: absolute; top: 0; left: 0; transform-origin: 0 0; font: 13px/20px var(--mono); }
.world svg { position: absolute; top: 0; left: 0; width: 1px; height: 1px; overflow: visible; fill: none; stroke: var(--edge); stroke-width: 1.5; }
.world svg g { transition: opacity 150ms ease-out; }
.world svg .arrow { fill: var(--edge); stroke: none; }
.world svg .near { stroke: var(--foreground); }
.world svg .near .arrow { fill: var(--foreground); }
.world svg .start { fill: var(--foreground); stroke: var(--foreground); }
.world svg .ring { stroke: var(--foreground); }
.world svg .failing { stroke: var(--destructive); }
.world svg .failing .arrow { fill: var(--destructive); }
.action.failing { box-shadow: 0 0 0 1px var(--destructive); color: var(--destructive); }
.state { position: absolute; top: 0; left: 0; box-sizing: border-box; padding: 4px; border: 0; border-radius: 12px; background: var(--tray); box-shadow: var(--shadow); font: inherit; text-align: left; cursor: grab; transition: opacity 150ms ease-out; }
.state:active { cursor: grabbing; }
.state:focus-visible { outline: 2px solid var(--foreground); outline-offset: 2px; }
.state span { display: block; padding: 8px 12px; overflow: hidden; border-radius: 8px; background: var(--card); box-shadow: var(--shadow); color: var(--foreground); text-overflow: ellipsis; white-space: nowrap; }
.state.failed span { background: color-mix(in oklab, var(--destructive) 12%, var(--card)); color: var(--destructive); }
.action { position: absolute; top: 0; left: 0; padding: 2px 6px; border-radius: 4px; background: var(--card); box-shadow: 0 0 0 1px var(--line); color: var(--prose); font-size: 11px; line-height: 16px; white-space: pre; pointer-events: none; transition: opacity 150ms ease-out; }
.action.near { color: var(--foreground); }
.far { opacity: 0.3; }
.controls { position: absolute; bottom: max(16px, env(safe-area-inset-bottom, 0px)); left: max(16px, env(safe-area-inset-left, 0px)); z-index: 2; display: flex; flex-direction: column; border-radius: 8px; background: var(--card); box-shadow: var(--shadow); overflow: hidden; }
.controls button { width: 32px; height: 32px; border: 0; background: none; color: var(--prose); font: 16px/1 var(--mono); cursor: pointer; }
.controls button:hover { background: var(--tray); color: var(--foreground); }
.controls button + button { box-shadow: 0 -1px 0 var(--line); }
`;

const getText = (label: string) => label.replaceAll("\\n", "\n").replaceAll(/\\(.)/g, "$1");

const getStateText = (lines: string) =>
  lines
    .trim()
    .split("\n")
    .map((line) => line.replace(/^\/\\ /, ""))
    .join(", ");

const escapeHtml = (text: string) =>
  text
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

const options = parseArgs({
  allowPositionals: true,
  options: { view: { type: "string" }, out: { type: "string" } },
});
const specPath = options.positionals.at(0);
if (specPath === undefined) {
  throw new Error(
    "Usage: state-diagram.ts <spec.ts|Spec.tla> [--view view.ts] [--out diagram.html]",
  );
}
const view: View | undefined =
  options.values.view === undefined
    ? undefined
    : (await import(pathToFileURL(resolve(options.values.view)).href)).default;

const directory = mkdtempSync(join(tmpdir(), "state-diagram-"));
const run = spawnSync(
  "npx",
  [
    "tla-ts",
    resolve(specPath),
    "-noTE",
    "-deadlock",
    "-dump",
    "dot,actionlabels",
    join(directory, "graph.dot"),
  ],
  { encoding: "utf8" },
);
if (run.error) throw run.error;
const graph = readFileSync(join(directory, "graph.dot"), "utf8");
rmSync(directory, { recursive: true });

const states = new Map<string, GraphState>();
const steps: GraphStep[] = [];
for (const line of graph.split("\n")) {
  const step = STEP.exec(line);
  if (step) steps.push({ fromId: step[1], toId: step[2], action: getText(step[3]) });
  const state = step ? null : STATE.exec(line);
  if (!state) continue;
  const assignments = getText(state[2]).trim().split("\n");
  states.set(state[1], {
    id: state[1],
    text: getStateText(getText(state[2])),
    variables: Object.fromEntries(
      assignments.map((assignment) => {
        const [name, ...value] = assignment.replace(/^\/\\ /, "").split(" = ");
        return [name, value.join(" = ")];
      }),
    ),
    isStart: state[3].includes("style = filled"),
  });
}

const violation = /^Error: (.+ is violated\.|Deadlock reached\.)$/m.exec(run.stdout)?.[1];
const traceTexts = [...run.stdout.matchAll(TRACE_STATE)].map((match) => getStateText(match[1]));
const failingText = traceTexts.at(-1);
const reached = [...states.values()];
const variableNames = Object.keys(reached.at(0)?.variables ?? {});
const hasOnly = (name: string, pattern: RegExp) =>
  reached.every((state) => pattern.test(state.variables[name]));
const countValues = (variables: string[]) =>
  new Set(reached.map((state) => JSON.stringify(variables.map((name) => state.variables[name]))))
    .size;
const statuses = variableNames.filter((name) => hasOnly(name, /^(".*"|TRUE|FALSE)$/));
const counters = variableNames
  .filter((name) => hasOnly(name, /^-?\d+$/) && countValues([name]) > 1)
  .toSorted((first, second) => countValues([first]) - countValues([second]))
  .slice(0, 1);
const grouping = (statuses.length > 0 ? statuses : counters).reduce(
  (kept, name) => {
    const rest = kept.filter((other) => other !== name);
    return rest.length > 0 && countValues(rest) === countValues(kept) ? rest : kept;
  },
  statuses.length > 0 ? statuses : counters,
);
const getAutomaticName = (state: GraphState) =>
  grouping.length === 0
    ? state.text
    : grouping
        .flatMap((name) => {
          const value = state.variables[name];
          if (value === "FALSE") return grouping.length === 1 ? [`not ${name}`] : [];
          if (value === "TRUE") return [name];
          return [value.startsWith('"') ? value.slice(1, -1) : `${name} = ${value}`];
        })
        .join(", ") || "start";
const getName = (state: GraphState) => (view ? view(state.variables) : getAutomaticName(state));
const summary = `${states.size.toLocaleString("en-US")} states${
  view
    ? `, grouped by ${basename(options.values.view ?? "")}`
    : grouping.length > 0
      ? `, grouped by ${grouping.join(", ")}`
      : ""
}`;
const names = new Map([...states.values()].map((state) => [state.id, getName(state)]));
const groups = Map.groupBy(states.values(), getName);
const actions = new Map<string, Set<string>>();
for (const step of steps) {
  const fromName = names.get(step.fromId);
  const toName = names.get(step.toId);
  if (fromName === undefined || toName === undefined || fromName === toName) continue;
  const key = JSON.stringify([fromName, toName]);
  actions.set(key, (actions.get(key) ?? new Set()).add(step.action.replace(/\(.*$/, "")));
}
const getLabel = (fromName: string, toName: string) =>
  [...(actions.get(JSON.stringify([fromName, toName])) ?? [])].join(", ");

const layout = getLayout(
  [...groups].map((group) => ({
    id: group[0],
    label: group[0],
    isStart: group[1].some((state) => state.isStart),
  })),
  [...actions.keys()].map((key) => {
    const [fromId, toId]: string[] = JSON.parse(key);
    return { fromId, toId, label: getLabel(fromId, toId) };
  }),
);
const rows = [...Map.groupBy(layout.nodes, (node) => node.left)]
  .toSorted((first, second) => first[0] - second[0])
  .map((column) => column[1].toSorted((first, second) => first.top - second.top));
const order = rows.flat().map((node) => node.id);

const sources = new Set([...actions.keys()].map((key): string => JSON.parse(key)[0]));

const traceNames = traceTexts.map(
  (text) => names.get(reached.find((state) => state.text === text)?.id ?? "") ?? "",
);
const traceSteps = new Set(
  traceNames.slice(1).map((name, index) => JSON.stringify([traceNames[index], name])),
);

const data: ViewerData = {
  nodes: rows.flatMap((row, rank) => {
    let left =
      -(row.reduce((total, node) => total + node.width, 0) + (row.length - 1) * NODE_GAP_PX) / 2;
    return row.map((node) => {
      const members = groups.get(node.id) ?? [];
      const placed = {
        id: node.id,
        title: members.map((state) => state.text).join("\n"),
        left,
        top: rank * ROW_GAP_PX,
        width: node.width,
        isStart: members.some((state) => state.isStart),
        isEnd: violation === undefined && !sources.has(node.id),
        isFailing: members.some((state) => state.text === failingText),
      };
      left += node.width + NODE_GAP_PX;
      return placed;
    });
  }),
  edges: [...actions.keys()].flatMap((key) => {
    const [fromId, toId]: string[] = JSON.parse(key);
    const backLabel = getLabel(toId, fromId);
    return backLabel !== "" && order.indexOf(toId) < order.indexOf(fromId)
      ? []
      : [
          {
            fromId,
            toId,
            label: getLabel(fromId, toId),
            backLabel,
            isFailing: traceSteps.has(key) || traceSteps.has(JSON.stringify([toId, fromId])),
          },
        ];
  }),
};
const title = basename(specPath);
const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
<div class="canvas">
<header>
<h1>${escapeHtml(title)}</h1>
<p class="verdict${violation ? " failed" : ""}">${escapeHtml(violation ?? "No error found")}</p>
<p>${escapeHtml(summary)}</p>
</header>
<div class="world"><svg aria-hidden="true"></svg></div>
<div class="controls">
<button type="button" class="zoom-in" aria-label="Zoom in">+</button>
<button type="button" class="zoom-out" aria-label="Zoom out">&minus;</button>
<button type="button" class="fit" aria-label="Fit to view">&#x26F6;</button>
</div>
</div>
<script>(${startViewer.toString()})(${JSON.stringify(data).replaceAll("<", "\\u003c")})</script>
</html>
`;
const outPath = resolve(options.values.out ?? "state-diagram.html");
writeFileSync(outPath, html);
console.log(`${violation ?? "No error found"}\n${summary}\n${outPath}`);
