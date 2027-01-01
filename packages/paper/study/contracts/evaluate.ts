import { join } from "node:path";
import { build } from "esbuild";

const [directory, name] = process.argv.slice(2);
const AMOUNTS = [-3, -2, -1, 0, 1, 2, 3];
const ACCOUNTS = ["alice", "bob", "carol"];
const getProduct = (...lists) =>
  lists.reduce((rows, list) => rows.flatMap((row) => list.map((value) => [...row, value])), [[]]);
const getArrays = (length) => getProduct(...Array.from({ length }, () => AMOUNTS));

const TASKS = {
  returns: (attempt) => attempt * 2,
  throws: () => {
    throw new Error("The task failed");
  },
  nests: (attempt, call) => call("withLock", ["returns", attempt]),
};

const CASES = {
  counter: {
    calls: [...AMOUNTS.map((amount) => ["increment", [amount]]), ["reset", []]],
    contracts: { increment: "Increment", reset: "Reset" },
    invariants: ["NonNegative"],
  },
  ledger: {
    calls: [
      ...getProduct(["deposit", "withdraw"], ACCOUNTS, AMOUNTS).map((row) => [
        row[0],
        row.slice(1),
      ]),
      ...getProduct(ACCOUNTS, ACCOUNTS, AMOUNTS).map((row) => ["transfer", row]),
    ],
    contracts: { deposit: "Deposit", withdraw: "Withdraw", transfer: "Transfer" },
    invariants: ["Solvent", "Backed"],
    ghost: "held",
  },
  lock: {
    calls: getProduct(Object.keys(TASKS), [-1, 0, 1, 2]).map((row) => ["withLock", row]),
    contracts: { withLock: "WithLock" },
    invariants: [],
  },
  job: {
    calls: [
      ["start", []],
      ["finish", []],
    ],
    contracts: { start: "Start", finish: "Finish" },
    invariants: ["RunsOnce"],
  },
  largest: {
    calls: [0, 1, 2, 3].flatMap(getArrays).map((values) => ["largest", [values]]),
    contracts: { largest: "Largest" },
    invariants: [],
  },
  triangle: {
    calls: [-2, -1, 0, 1, 2, 3, 4, 5, 6, 7, 8].map((size) => ["triangle", [size]]),
    contracts: { triangle: "Triangle" },
    invariants: [],
  },
};
const MAXIMUM_DEPTH = 3;
const plan = CASES[name];

const bundle = await build({
  stdin: {
    contents: `export * as subject from "./${name}"; export * as rules from "./${name}.tla";`,
    resolveDir: directory,
    loader: "ts",
  },
  alias: { tla: join(import.meta.dirname, "runtime.ts") },
  bundle: true,
  format: "cjs",
  write: false,
});
const create = new Function("module", `"use strict";${bundle.outputFiles[0].text}`);

const load = () => {
  const module = { exports: {} };
  create(module);
  const run = {
    subject: module.exports.subject,
    rules: module.exports.rules,
    ghost: 0,
    broken: undefined,
  };
  const read = (ghost) => ({
    ...structuredClone(
      Object.fromEntries(
        Object.entries(run.subject).filter((entry) => typeof entry[1] !== "function"),
      ),
    ),
    ...(plan.ghost && { [plan.ghost]: ghost }),
  });
  const attempt = (action) => {
    try {
      return { ok: true, value: action() };
    } catch (error) {
      return { ok: false, error };
    }
  };
  run.read = () => read(run.ghost);
  run.call = (action, args) => {
    const before = read(run.ghost);
    const taskCalls = [];
    const actual = args.map((value) =>
      name === "lock" && typeof value === "string"
        ? (...taskArgs) => {
            const inner = attempt(() => TASKS[value](...taskArgs, run.call));
            taskCalls.push({ args: taskArgs, exit: inner });
            if (inner.ok) return inner.value;
            throw inner.error;
          }
        : structuredClone(value),
    );
    const exit = attempt(() => run.subject[action](...actual));
    const shown = args.map((value) =>
      name === "lock" && typeof value === "string" ? taskCalls : value,
    );
    const ghosts = plan.ghost ? AMOUNTS.map((amount) => run.ghost + amount) : [run.ghost];
    const kept = ghosts.find(
      (ghost) => run.rules[plan.contracts[action]].rule(shown, before, read(ghost), exit) === true,
    );
    if (kept === undefined) run.broken ??= `${action}(${JSON.stringify(args)})`;
    else run.ghost = kept;
    if (exit.ok) return exit.value;
    throw exit.error;
  };
  run.findBroken = () =>
    run.broken ?? plan.invariants.find((invariant) => run.rules[invariant](run.read()) !== true);
  return run;
};

const replay = (path) => {
  const run = load();
  if (run.rules.Init && !run.rules.Init(run.read())) return { broken: "Init", key: "" };
  for (const step of path) {
    try {
      run.call(step[0], step[1]);
    } catch {
      // HACK: run.call rethrows what the action threw, and a contract may allow any error
      if (run.broken) break;
    }
  }
  return { broken: run.findBroken(), key: JSON.stringify(run.read()) };
};

const isJobFinished = (path) => {
  const run = load();
  const statuses = [run.subject.status];
  for (const step of [...path, ...plan.calls, ...plan.calls, ...plan.calls]) {
    run.subject[step[0]]();
    statuses.push(run.subject.status);
  }
  return (
    statuses.includes("done") &&
    statuses.lastIndexOf("queued") < statuses.lastIndexOf("running") &&
    statuses.lastIndexOf("running") < statuses.lastIndexOf("done")
  );
};

const explore = () => {
  const first = replay([]);
  if (first.broken) return { verdict: "fail", broken: first.broken, path: [] };
  const seen = new Set([first.key]);
  let level = [[]];
  for (let depth = 0; depth < MAXIMUM_DEPTH; depth++) {
    const next = [];
    for (const path of level)
      for (const step of plan.calls) {
        const result = replay([...path, step]);
        if (result.broken) return { verdict: "fail", broken: result.broken, path: [...path, step] };
        if (seen.has(result.key)) continue;
        seen.add(result.key);
        next.push([...path, step]);
      }
    level = next;
  }
  if (name === "job") {
    const schedules = [
      [],
      ...[1, 2, 3, 4].flatMap((length) => getProduct(...Array.from({ length }, () => plan.calls))),
    ];
    const stuck = schedules.find((path) => !isJobFinished(path));
    if (stuck) return { verdict: "fail", broken: "liveness", path: stuck };
  }
  return { verdict: "pass", states: seen.size };
};

let result;
try {
  result = explore();
} catch (error) {
  result = { verdict: "fail", broken: String(error), path: [] };
}
process.stdout.write(JSON.stringify(result));
