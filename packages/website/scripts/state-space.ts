import { createReadStream, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
import { forceLink, forceManyBody, forceSimulation, forceX, forceY, forceZ } from "d3-force-3d";
import { StateSpaceError } from "../src/lib/errors";

const OUTPUT = "src/app/blog/state-space.json";
const EDGE = /^(-?\d+) -> (-?\d+) \[label="([^"]*)"/;
const NODE = /^(-?\d+) \[label=/;
const STEP = /^State \d+: <(\w+(?:\([^)]*\))?) line/;
const TESTS = [
  ["settle(0,FALSE)"],
  ["settle(0,TRUE)"],
  ["set(1)", "settle(0,FALSE)", "settle(1,FALSE)"],
];
const DEPTH_GAP = 150;
const TICKS = 400;
const DIGITS = 1000;

const folder = process.argv[2];
if (!folder) throw new StateSpaceError("Pass the folder that holds g.dot and log.txt.");

const indexes = new Map<string, number>();
const parents: number[] = [];
const depths: number[] = [];
const calls: string[] = [];
const edges: { from: number; to: number }[] = [];
const steps = new Map<string, number>();

const addState = (id: string, parent: number, call: string) => {
  const index = indexes.size;
  indexes.set(id, index);
  parents.push(parent);
  depths.push(parent === -1 ? 0 : depths[parent] + 1);
  calls.push(call);
  return index;
};

for await (const line of createInterface({ input: createReadStream(`${folder}/g.dot`) })) {
  const edge = EDGE.exec(line);
  if (!edge) {
    const node = NODE.exec(line);
    if (node && indexes.size === 0) addState(node[1], -1, "");
    continue;
  }
  const from = indexes.get(edge[1]);
  if (from === undefined) throw new StateSpaceError(`No edge reaches state ${edge[1]}.`);
  const target = indexes.get(edge[2]) ?? addState(edge[2], from, edge[3]);
  steps.set(`${from} ${edge[3]}`, target);
  if (from !== target) edges.push({ from, to: target });
}

const getStates = (path: string[]) => {
  const states = [0];
  for (const call of path) {
    const next = steps.get(`${states[states.length - 1]} ${call}`);
    if (next === undefined) throw new StateSpaceError(`${path.join(", ")} is not in the graph.`);
    states.push(next);
  }
  return states;
};

const broken = readFileSync(`${folder}/log.txt`, "utf8")
  .split("Error: Invariant viewIsCurrent is violated.")
  .slice(1)
  .map((trace) => {
    const path = trace.split("\n").flatMap((line) => STEP.exec(line)?.[1] ?? []);
    return getStates(path)[path.length];
  });

const nodes = depths.map((depth) => ({ depth, x: depth * DEPTH_GAP, y: 0, z: 0 }));
const middle = (Math.max(...depths) * DEPTH_GAP) / 2;
forceSimulation(
  nodes.map((node, index) => Object.assign(node, { y: Math.sin(index), z: Math.cos(index) })),
  3,
)
  .force(
    "link",
    forceLink(edges.map((edge) => ({ source: edge.from, target: edge.to }))).distance(18),
  )
  .force("charge", forceManyBody().strength(-34))
  .force(
    "depth",
    forceX((node: { depth: number }) => node.depth * DEPTH_GAP - middle).strength(0.7),
  )
  .force("down", forceY(0).strength(0.05))
  .force("near", forceZ(0).strength(0.05))
  .stop()
  .tick(TICKS);

const reach = Math.max(...nodes.map((node) => Math.hypot(node.y, node.z)));
const getShare = (value: number) => Math.round((value / reach) * DIGITS) / DIGITS;
const places = nodes.map((node) => ({
  across: getShare(node.x),
  down: getShare(node.y),
  near: getShare(node.z),
}));

writeFileSync(
  OUTPUT,
  `${JSON.stringify({ places, depths, parents, calls, edges, broken, tests: TESTS.map(getStates) })}\n`,
);
console.log(`${places.length} states, ${edges.length} edges, ${new Set(broken).size} broken`);
