import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const read = (name) =>
  readFileSync(join(import.meta.dirname, "data", name), "utf8")
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line));
const rows = [
  ...new Map(read("study.jsonl").map((row) => [`${row.file} ${row.index}`, row])).values(),
];
const isErrorText = (text) =>
  /Assert evaluated to FALSE|Evaluating invariant|is violated/.test(text);
const getChecked = (row) => {
  if (row.tla.exit === 0) return "pass";
  return [12, 14, 76].includes(row.tla.exit) ||
    (row.tla.exit === 75 && isErrorText(row.tla.message))
    ? "fail"
    : "none";
};
const getExplored = (row) =>
  ({ pass: "pass", violation: "fail", error: "fail" })[row.node?.verdict] ?? "none";
const getLength = (row) => 1 + row.tla.steps.length + (row.tla.thrower ? 1 : 0);
const getMedian = (values) => {
  const sorted = [...values].sort((left, right) => left - right);
  const middle = sorted.length / 2;
  return sorted.length % 2 ? sorted[Math.floor(middle)] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const count = (list, test) => list.filter(test).length;
const plain = rows
  .filter((row) => row.mutant === null)
  .sort((left, right) => left.file.localeCompare(right.file));
const faults = rows.filter((row) => row.mutant !== null);
const decided = faults.filter((row) => getChecked(row) !== "none" && getExplored(row) !== "none");
const agreed = decided.filter((row) => getChecked(row) === getExplored(row));
const failing = agreed.filter((row) => getChecked(row) === "fail");
const passing = agreed.filter((row) => getChecked(row) === "pass");
const traced = failing.filter((row) => row.replay !== undefined);
const sampled = failing.filter((row) => row.random100 !== undefined);
const modes = Map.groupBy(read("modes.jsonl"), (row) => row.file);
const getCounts = (row) => `${row.generated} ${row.distinct}`;
const byMode = [...modes.values()].map((list) =>
  Object.fromEntries(list.map((row) => [row.mode, row])),
);
const slowdowns = byMode.map((run) => run.off.ms / run.on.ms);
const format = (value) => value.toLocaleString("en-US").replaceAll(",", "{,}");
const services = read("services.jsonl");
const getServiceChecked = (row) => {
  if (row.tla.exit === 0) return "pass";
  return [12, 14].includes(row.tla.exit) ||
    (row.tla.exit === 75 && isErrorText(row.tla.message)) ||
    row.tla.message.includes("never finishes")
    ? "fail"
    : "none";
};
const getServiceExplored = (row) =>
  ({ pass: "pass", violation: "fail", error: "fail", hang: "fail" })[row.node.verdict] ?? "none";
const isServiceDecided = (row) =>
  getServiceChecked(row) !== "none" && getServiceExplored(row) !== "none";
const isServiceAgreed = (row) => getServiceChecked(row) === getServiceExplored(row);
const cases = services.filter((row) => row.mutant === null);
const serviceFaults = services.filter((row) => row.mutant !== null);
const serviceDecided = serviceFaults.filter(isServiceDecided);
const serviceFailing = serviceDecided.filter((row) => getServiceExplored(row) === "fail");
const isTracedByBoth = (row) => row.tla.exit === 12 && row.node.verdict === "violation";
const SERVICES = [
  ["bank-unlocked", "Withdraw from an account without a lock"],
  ["bank-mutex", "The same, with a mutex"],
  ["save-limit-2", "Save a draft, two requests at a time"],
  ["save-limit-1", "The same, one request at a time"],
  ["loader-clear-before", "Clear the cache, then write"],
  ["loader-clear-after", "Write, then clear the cache"],
  ["memoize-clear-after", "Write, then clear the cache"],
  ["lru-fetch", "Write, then delete the entry"],
  ["lru-fetch-ignore", "The same, with \\code{ignoreFetchAbort}"],
  ["query-remove", "Write, then remove the query"],
  ["query-invalidate", "Write, then invalidate the query"],
  ["persist-default", "Change a setting while it is loading"],
  ["persist-merge", "The same, with a custom \\code{merge}"],
];
const REASONS = {
  results: "Result",
  state: "Final state",
  "later calls": "Later result",
  isChoiceKept: "Invariant",
};
const serviceRows = SERVICES.map((entry) => {
  const row = cases.find((candidate) => candidate.name === entry[0]);
  return `${row.library ? `\\code{${row.library.split("/").at(-1)}}` : "None"} & ${entry[1]} & ${row.node.verdict === "pass" ? "--" : `${REASONS[row.node.reason]} & ${row.node.depth}`}${row.node.verdict === "pass" ? " & --" : ""} & ${row.tla.exit === 0 ? "--" : row.tla.length} \\\\`;
});
const scale = read("scale.jsonl");
const scaleRows = [...Map.groupBy(scale, (row) => row.name)].map(
  (entry) =>
    `\\code{${cases.find((row) => row.name === entry[0]).library}} & ${[1, 2, 3, 4]
      .map((calls) => entry[1].find((row) => row.calls === calls))
      .map((row) =>
        row === undefined || row.exit === "timeout"
          ? "-- & --"
          : `${format(row.states)} & ${(row.ms / 1000).toFixed(1)}`,
      )
      .join(" & ")} \\\\`,
);
const macros = {
  Harnesses: plain.length,
  Packages: new Set(plain.map((row) => row.target)).size,
  Faults: faults.length,
  Decided: decided.length,
  Agreed: agreed.length,
  Undecided: faults.length - decided.length,
  Failing: failing.length,
  Passing: passing.length,
  SameLength: count(failing, (row) => getLength(row) === row.node.depth),
  Traced: traced.length,
  Replayed: count(traced, (row) => row.replay === getLength(row)),
  InitialFailures: failing.length - traced.length,
  LengthTwo: count(failing, (row) => row.node.depth === 2),
  LengthMore: count(failing, (row) => row.node.depth > 2),
  LongestTrace: Math.max(...failing.map((row) => row.node.depth)),
  RandomHundred: count(sampled, (row) => row.random100 === 20),
  RandomSome: count(sampled, (row) => row.random100 < 20),
  RandomThousand: count(sampled, (row) => row.random1000 === 20),
  Neither: count(faults, (row) => getChecked(row) === "none" && getExplored(row) === "none"),
  ExploredFailing: count(faults, (row) => getExplored(row) === "fail"),
  ExploredUndecided: count(faults, (row) => getExplored(row) === "none"),
  MoreStates: count(plain, (row) => row.tla.distinct > row.node.states),
  FewerStates: count(plain, (row) => row.tla.distinct < row.node.states),
  ZeroStates: count(passing, (row) => row.tla.distinct === 0),
  MedianCheck: (getMedian(byMode.map((run) => run.on.ms)) / 1000).toFixed(1),
  LongestCheck: (Math.max(...byMode.map((run) => run.on.ms)) / 1000).toFixed(1),
  EqualOff: count(byMode, (run) => getCounts(run.on) === getCounts(run.off)),
  EqualBoth: count(byMode, (run) => getCounts(run.on) === getCounts(run.differential)),
  MedianSlowdown: getMedian(slowdowns).toFixed(1),
  LongestSlowdown: Math.max(...slowdowns).toFixed(1),
};
const names = plain.map((row) => {
  const own = faults.filter((fault) => fault.file === row.file);
  const same = own.filter((fault) => agreed.includes(fault));
  return `${[
    `\\code{${row.file.replace(".ts", "")}}`,
    row.actions,
    row.invariants,
    row.tla.distinct,
    row.node.states,
    row.tla.depth,
    count(same, (fault) => passing.includes(fault)),
    count(same, (fault) => failing.includes(fault)),
    own.length - same.length,
  ].join(" & ")} \\\\`;
});
const proofFaults = [
  ...new Map(read("proof-faults.jsonl").map((row) => [`${row.file} ${row.index}`, row])).values(),
]
  .filter((row) => row.index > 0)
  .map((row) => ({
    ...row,
    isAccepted: row.exit === 0,
    explored: getExplored(
      faults.find((fault) => fault.file === row.file && fault.index === row.index),
    ),
  }));
const countOutcome = (explored, exits) =>
  count(proofFaults, (row) => row.explored === explored && exits.includes(row.exit));
const contractFaults = read("contracts.jsonl").filter((row) => row.mutant !== null);
const CONTRACT_MODULES = {
  counter: "Invariant",
  ledger: "Ghost total, modular calls",
  lock: "Unknown callback",
  job: "Status changes and liveness",
  largest: "Loop, inferred invariant",
  triangle: "Loop, stated invariant",
};
const isAccepted = (row) => row.proof.exit === 0;
const contractRows = Object.entries(CONTRACT_MODULES).map((entry) => {
  const own = contractFaults.filter((row) => row.name === entry[0]);
  const countBy = (verdict, options) =>
    count(own, (row) => isAccepted(row) === options.isProved && row.node.verdict === verdict);
  return `${[
    `\\code{${entry[0]}}`,
    entry[1],
    own.length,
    countBy("pass", { isProved: true }),
    countBy("fail", { isProved: false }),
    countBy("pass", { isProved: false }),
    count(own, (row) => row.node.verdict === "none"),
    countBy("fail", { isProved: true }),
  ].join(" & ")} \\\\`;
});
Object.assign(macros, {
  ProofHarnesses: new Set(proofFaults.map((row) => row.file)).size,
  ProofFaults: proofFaults.length,
  ProofWrong: count(proofFaults, (row) => row.explored === "fail"),
  ProofUnsound: count(proofFaults, (row) => row.explored === "fail" && row.isAccepted),
  ProofFailed: count(proofFaults, (row) => row.explored === "fail" && row.exit === 3),
  ProofThrows: count(
    proofFaults,
    (row) =>
      row.explored === "fail" &&
      row.message.startsWith("Error: The first argument of Assert") &&
      !row.message.includes("tla-ts can't"),
  ),
  ProofRefused: count(
    proofFaults,
    (row) => row.explored === "fail" && (row.exit === 75 || row.exit === 255),
  ),
  ProofTimeouts: count(
    proofFaults,
    (row) => row.explored === "fail" && !row.isAccepted && ![3, 75, 255].includes(row.exit),
  ),
  ProofRight: count(proofFaults, (row) => row.explored === "pass"),
  ProofAccepted: count(proofFaults, (row) => row.explored === "pass" && row.isAccepted),
  ProofStricter: count(proofFaults, (row) => row.explored === "pass" && !row.isAccepted),
  ProofRightFailed: countOutcome("pass", [3]),
  ProofRightRefused: countOutcome("pass", [75, 255]),
  ProofRightTimeouts: countOutcome("pass", ["timeout"]),
  ProofUndecidedFailed: countOutcome("none", [3]),
  ProofUndecidedRefused: countOutcome("none", [75, 255]),
  ProofUndecidedTimeouts: countOutcome("none", ["timeout"]),
  ProofUndecided: count(proofFaults, (row) => row.explored === "none"),
  ProofUndecidedAccepted: count(proofFaults, (row) => row.explored === "none" && row.isAccepted),
  ContractFaults: contractFaults.length,
  ContractWrong: count(contractFaults, (row) => row.node.verdict === "fail"),
  ContractCalls: count(
    contractFaults,
    (row) =>
      row.node.verdict === "fail" && row.proof.hasRun && !row.proof.text.includes("breaks Init"),
  ),
  ContractStarts: count(
    contractFaults,
    (row) => row.node.verdict === "fail" && row.proof.text.includes("breaks Init"),
  ),
  ServiceCases: cases.length,
  ServicePackages: new Set(cases.flatMap((row) => row.library ?? [])).size,
  ServiceAgreed: count(cases, isServiceAgreed),
  ServiceWrong: count(cases, (row) => getServiceExplored(row) === "fail"),
  ServiceRight: count(cases, (row) => getServiceExplored(row) === "pass"),
  ServiceFlagged: count(
    cases,
    (row) => getServiceExplored(row) === "pass" && getServiceChecked(row) === "fail",
  ),
  ServiceFaults: serviceFaults.length,
  ServiceDecided: serviceDecided.length,
  ServiceDecidedAgreed: count(serviceDecided, isServiceAgreed),
  ServiceUndecided: serviceFaults.length - serviceDecided.length,
  ServiceFailing: serviceFailing.length,
  ServicePassing: serviceDecided.length - serviceFailing.length,
  ServiceTraced: count(serviceFailing, isTracedByBoth),
  ServiceSameLength: count(
    serviceFailing,
    (row) => isTracedByBoth(row) && row.tla.length === row.node.depth,
  ),
  ServiceLongest: (Math.max(...cases.map((row) => row.tla.ms)) / 1000).toFixed(1),
  WrongTotal:
    count(proofFaults, (row) => row.explored === "fail") +
    count(contractFaults, (row) => row.node.verdict === "fail"),
});
const lines = Object.entries(macros).map(
  (entry) =>
    `\\newcommand{\\num${entry[0]}}{${typeof entry[1] === "number" ? format(entry[1]) : entry[1]}}`,
);
writeFileSync(
  join(import.meta.dirname, "../generated.tex"),
  `${lines.join("\n")}\n\\newcommand{\\agreementRows}{%\n${names.join("\n")}\n}\n\\newcommand{\\contractRows}{%\n${contractRows.join("\n")}\n}\n\\newcommand{\\serviceRows}{%\n${serviceRows.join("\n")}\n}\n\\newcommand{\\scaleRows}{%\n${scaleRows.join("\n")}\n}\n`,
);
console.log(lines.join("\n"));
for (const row of faults.filter((fault) => !agreed.includes(fault)))
  console.log(
    row.file,
    row.index,
    row.tla.exit,
    getChecked(row),
    getExplored(row),
    row.node?.verdict ?? row.failed?.slice(0, 60),
  );
