import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
// eslint-disable-next-line import/extensions
import { getLayout } from "./layout.ts";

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

const STATE_HEIGHT_PX = 22;
const LABEL_HEIGHT_PX = 16;
const STEP = /^(-?\d+) -> (-?\d+) \[label="((?:[^"\\]|\\.)*)"/;
const STATE = /^(-?\d+) \[label="((?:[^"\\]|\\.)*)"(.*)$/;
const TRACE_STATE = /^State \d+: .*\n((?:.+\n)+)/gm;
const STYLE = `
:root { color-scheme: light dark; --background: #fdfdfc; --foreground: #21201c; --card: #fff; --border: rgb(33 32 28 / 0.094); --input: #dad9d6; --faint: #74746e; --prose: #42413e; --destructive: oklch(57.7% 0.245 27.325); --success: #2b8a4a; }
@media (prefers-color-scheme: dark) { :root { --background: #111110; --foreground: #eeeeec; --card: #191918; --border: rgb(238 238 236 / 0.113); --input: #3b3a37; --faint: #8a8982; --prose: #cdccc8; --destructive: oklch(70.4% 0.191 22.216); --success: #4cc38a; } }
body { margin: 0; padding: 32px 24px; background: var(--background); color: var(--prose); font: 14px/1.5 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif; }
h1 { margin: 0; color: var(--foreground); font: 400 18px/1.4 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
p { margin: 4px 0 0; color: var(--faint); }
.verdict { color: var(--success); }
.verdict.failed { color: var(--destructive); }
.scroller { margin: 28px -24px 0; padding: 0 24px 24px; overflow-x: auto; }
.chart { position: relative; font: 12px/16px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; }
.chart svg { position: absolute; inset: 0; fill: none; stroke: var(--input); }
.chart svg .arrow { fill: var(--input); stroke: none; }
.state { position: absolute; box-sizing: border-box; height: ${STATE_HEIGHT_PX}px; padding: 2px 8px; overflow: hidden; border: 1px solid var(--border); border-radius: 6px; background: var(--card); color: var(--foreground); text-overflow: ellipsis; white-space: nowrap; }
.state.failed { border-color: transparent; background: color-mix(in oklab, var(--destructive) 15%, transparent); color: var(--destructive); }
.action { position: absolute; height: ${LABEL_HEIGHT_PX}px; background: var(--background); color: var(--faint); font-size: 11px; text-align: center; white-space: nowrap; }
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
  ["tla-ts", resolve(specPath), "-noTE", "-dump", "dot,actionlabels", join(directory, "graph.dot")],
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
const failingText = [...run.stdout.matchAll(TRACE_STATE)]
  .map((match) => getStateText(match[1]))
  .at(-1);
const getName = (state: GraphState) => (view ? view(state.variables) : state.text);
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

const layout = getLayout(
  [...groups].map((group) => ({
    id: group[0],
    label: group[0],
    isStart: group[1].some((state) => state.isStart),
  })),
  [...actions].map((action) => {
    const [fromId, toId]: string[] = JSON.parse(action[0]);
    return { fromId, toId, label: [...action[1]].join(", ") };
  }),
);

const title = basename(specPath);
const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${escapeHtml(title)}</title>
<style>${STYLE}</style>
<h1>${escapeHtml(title)}</h1>
<p class="verdict${violation ? " failed" : ""}">${escapeHtml(violation ?? "No error found")}</p>
<p>${states.size.toLocaleString("en-US")} states${view ? ` drawn as ${groups.size.toLocaleString("en-US")}` : ""}</p>
<div class="scroller">
<div class="chart" style="width:${layout.width}px;height:${layout.height}px">
<svg width="${layout.width}" height="${layout.height}" aria-hidden="true">
${layout.edges.map((edge) => `<path d="${edge.line}"/><path class="arrow" d="${edge.arrow}"/>`).join("\n")}
</svg>
${layout.edges
  .map(
    (edge) =>
      `<span class="action" style="left:${edge.labelLeft}px;top:${edge.labelTop}px;width:${edge.labelWidth}px">${escapeHtml(edge.label)}</span>`,
  )
  .join("\n")}
${layout.nodes
  .map((node) => {
    const members = groups.get(node.id) ?? [];
    const isFailing = members.some((state) => state.text === failingText);
    return `<span class="state${isFailing ? " failed" : ""}" title="${escapeHtml(members.map((state) => state.text).join("\n"))}" style="left:${node.left}px;top:${node.top}px;width:${node.width}px">${escapeHtml(node.id)}</span>`;
  })
  .join("\n")}
</div>
</div>
</html>
`;
const outPath = resolve(options.values.out ?? "state-diagram.html");
writeFileSync(outPath, html);
console.log(
  `${violation ?? "No error found"}\n${states.size} states${view ? `, drawn as ${groups.size}` : ""}\n${outPath}`,
);
