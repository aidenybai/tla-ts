import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SpecificationError } from "./errors";
import type { BindingNode, NodeInventory } from "./node-bindings";
import { ECMASCRIPT_DIRECTORY, OPERATOR_PATTERN, readParts, writeModule } from "./tla-modules";

const NODE_DIRECTORY = join(ECMASCRIPT_DIRECTORY, "node");
const parts = readParts(NODE_DIRECTORY);
const inventory: NodeInventory = JSON.parse(
  readFileSync(join(NODE_DIRECTORY, "bindings.json"), "utf8"),
);
const ADDED: Record<string, Record<string, BindingNode>> = {
  buffer: { setBufferPrototype: { kind: "function", length: 1 } },
  builtins: {
    config: {
      kind: "value",
      value: JSON.stringify({ target_defaults: {}, variables: inventory.variables }),
    },
  },
};
const bindings = Object.entries(inventory.bindings).map(
  (entry): [string, Record<string, BindingNode>] => [entry[0], { ...entry[1], ...ADDED[entry[0]] }],
);
const implemented = new Set(
  parts.flatMap((text) => [...text.matchAll(OPERATOR_PATTERN)].map((match) => match[1])),
);

const BASES_PATTERN = /^NodeBases_(\w+) == <<([^>]*)>>$/gm;
const bases = new Map(
  parts
    .flatMap((text) => [...text.matchAll(BASES_PATTERN)])
    .map((match) => [match[1], [...match[2].matchAll(/"(\w+)"/g)].map((name) => name[1])]),
);

const getUnits = (text: string) =>
  /^[ !#-[\]-~]*$/.test(text)
    ? `N("${text}")`
    : `<<${Array.from(text, (_character, index) => text.charCodeAt(index)).join(", ")}>>`;
const getString = (text: string) => `Str(${getUnits(text)})`;
const getValue = (value: string | number | boolean | null) => {
  if (value === null) return "Null";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (typeof value === "string") return getString(value);
  return Number.isInteger(value) && Math.abs(value) < 2 ** 31
    ? `IntV(${value < 0 ? `0 - ${-value}` : value})`
    : `Num(StrToNum(${getUnits(String(value))}))`;
};

const readOnly = new Map(
  Object.entries(inventory.readOnly).map((entry) => [entry[0].replaceAll(".", "_"), entry[1]]),
);
const getFlag = (path: string) => {
  const isConfigurable = readOnly.get(path);
  return isConfigurable === undefined ? "" : `, ${isConfigurable ? "TRUE" : "FALSE"}`;
};

const getMembers = (path: string, members: Record<string, BindingNode>) =>
  `<<${Object.entries(members)
    .map(
      (entry) =>
        `<<${getString(entry[0])}, ${
          entry[1].kind === "symbol" && !implemented.has(`NodeValue_${path}_${entry[0]}`)
            ? `[k |-> "symbol", name |-> "${entry[0]}"]`
            : getShape(`${path}_${entry[0]}`, entry[1])
        }${getFlag(`${path}_${entry[0]}`)}>>`,
    )
    .join(", ")}>>`;

const getShape = (path: string, node: BindingNode): string => {
  if (implemented.has(`NodeValue_${path}`)) return `[k |-> "own", name |-> "${path}"]`;
  switch (node.kind) {
    case "function":
      return `[k |-> "function", length |-> ${node.length}]`;
    case "class":
      return `[k |-> "class", length |-> ${node.length}, methods |-> ${getMembers(path, node.methods)}, statics |-> ${getMembers(path, node.statics)}]`;
    case "accessor":
      return `[k |-> "accessor"]`;
    case "symbol":
      throw new SpecificationError(`${path} is a symbol outside an object`);
    case "value":
      return `[k |-> "value", v |-> ${getValue(node.value)}]`;
    case "infinity":
      return `[k |-> "value", v |-> Num(PosInf)]`;
    case "bigint":
      return `[k |-> "value", v |-> StringToBigInt(N("${node.text}"))]`;
    case "undefined":
      return `[k |-> "value", v |-> Undefined]`;
    case "typed":
      return `[k |-> "typed", name |-> "${node.name}", length |-> ${node.length}]`;
    case "array":
      return `[k |-> "array", items |-> <<${node.items.map((item) => getShape(path, item)).join(", ")}>>]`;
    case "map":
      return `[k |-> "map", entries |-> <<${node.entries
        .map((entry) => `<<${getShape(path, entry[0])}, ${getShape(path, entry[1])}>>`)
        .join(", ")}>>]`;
    case "object":
      return `[k |-> "object", isBare |-> ${node.isBare ? "TRUE" : "FALSE"}, members |-> ${getMembers(path, node.members)}]`;
  }
};

interface BindingCoverage {
  members: number;
  implemented: number;
  missing: string[];
}

const coverage = new Map<string, BindingCoverage>();
const getArms = (binding: string, members: Record<string, BindingNode>) => {
  const ledger: BindingCoverage = { members: 0, implemented: 0, missing: [] };
  coverage.set(binding, ledger);
  const getArm = (name: string, operators: readonly string[], text: string, isSigned = false) => {
    ledger.members += 1;
    const found = operators.find((operator) => implemented.has(operator));
    if (found === undefined) {
      ledger.missing.push(name);
      return [];
    }
    ledger.implemented += 1;
    const call = `${found}${text}`;
    return [
      `m = "${name}" -> ${isSigned ? `IF NodeHasSlot(s, this, "asyncId") THEN ${call} ELSE NodeRefuseReceiver(s)` : call}`,
    ];
  };
  return Object.entries(members).flatMap((entry) => {
    const node = entry[1];
    const operator = `Node_${binding}_${entry[0]}`;
    if (node.kind === "function") return getArm(entry[0], [operator], "(s, this, a)");
    if (node.kind !== "class") return [];
    const inherited = bases.get(`${binding}_${entry[0]}`) ?? [];
    const isSigned = inherited.includes("Async");
    return [
      ...getArm(
        entry[0],
        [`${operator}_new`, operator],
        "(s, IF nt = Undefined THEN this ELSE nt, a)",
      ),
      ...Object.entries(node.methods).flatMap((method) =>
        method[1].kind === "function" || method[1].kind === "class"
          ? getArm(
              `${entry[0]}.${method[0]}`,
              [`${operator}_${method[0]}`, ...inherited.map((base) => `Node${base}_${method[0]}`)],
              "(s, this, a)",
              isSigned,
            )
          : method[1].kind === "accessor"
            ? [
                ...getArm(
                  `${entry[0]}.${method[0]}`,
                  [
                    `${operator}_${method[0]}_get`,
                    ...inherited.map((base) => `Node${base}_${method[0]}_get`),
                  ],
                  "(s, this)",
                  isSigned,
                ),
                ...inherited
                  .map((base) => `Node${base}_${method[0]}_set`)
                  .filter((setter) => implemented.has(setter))
                  .map((setter) => `m = "${entry[0]}.${method[0]}=" -> ${setter}(s, this, a[1])`),
              ]
            : [],
      ),
    ];
  });
};

const symbols = new Map(
  Object.values(inventory.bindings).flatMap((members) =>
    [
      ...Object.entries(members),
      ...Object.values(members).flatMap((node) =>
        node.kind === "object" ? Object.entries(node.members) : [],
      ),
    ].flatMap((entry): [string, string][] =>
      entry[1].kind === "symbol" ? [[entry[0], entry[1].text]] : [],
    ),
  ),
);
const hidden = inventory.bindings.util?.privateSymbols;
const isHidden = (name: string) => hidden?.kind === "object" && name in hidden.members;
const symbolNames = [
  ...[...symbols.keys()].filter(isHidden),
  ...[...symbols.keys()].filter((name) => !isHidden(name)),
];

const values = [...implemented].filter((name) => name.startsWith("NodeValue_"));
const tables = [
  `NodeSymbolNames == <<${symbolNames.map((name) => `"${name}"`).join(", ")}>>`,
  `NodeSymbolTexts == <<${symbolNames.map((name) => getUnits(symbols.get(name) ?? "")).join(", ")}>>`,
  `NodePrivateCount == ${symbolNames.filter(isHidden).length}`,
  `NodeVersionText == ${getUnits(inventory.version)}`,
  `NodeArch == ${getUnits(inventory.arch)}`,
  `NodePlatform == ${getUnits(inventory.platform)}`,
  `NodeVersions == <<${Object.entries(inventory.versions)
    .map((entry) => `<<${entry.map(getString).join(", ")}>>`)
    .join(", ")}>>`,
  `NodeRelease == <<${Object.entries(inventory.release)
    .map((entry) => `<<${entry.map(getString).join(", ")}>>`)
    .join(", ")}>>`,
  ...Object.entries(inventory.results).map(
    (entry) => `NodeShape_${entry[0].replace(".", "_")} == ${getShape(entry[0], entry[1])}`,
  ),
  ...bindings.flatMap((entry) => [
    `NodeShape_${entry[0]} == [k |-> "object", isBare |-> FALSE, members |-> ${getMembers(entry[0], entry[1])}]`,
    `WebNode_${entry[0]}Builtin(s, f, m, this, a, nt) ==\n  CASE ${[
      ...getArms(entry[0], entry[1]),
      `OTHER -> NodeStop(N("${entry[0]}"), m)`,
    ].join("\n    [] ")}`,
  ]),
  `NodeShapes == [${bindings.map((entry) => `${entry[0]} |-> NodeShape_${entry[0]}`).join(", ")}]`,
  `NodeOwnValue(s, name) ==\n  CASE ${values
    .map((name) => `name = "${name.slice("NodeValue_".length)}" -> ${name}(s)`)
    .join("\n    [] ")}`,
];

const names = new Set(
  ["DOM.tla", "Worker.tla"].flatMap((file) =>
    [...readFileSync(join(ECMASCRIPT_DIRECTORY, file), "utf8").matchAll(OPERATOR_PATTERN)].map(
      (match) => match[1],
    ),
  ),
);
const inheritedCount = names.size;
writeModule(
  {
    name: "Node",
    base: "Worker",
    origin: "scripts/build-node.ts from the files in node",
    sources: [tables.join("\n"), ...parts.map((text) => text.replaceAll(BASES_PATTERN, ""))],
  },
  names,
);
writeFileSync(
  join(import.meta.dirname, "../tests/conformance/node-bindings.json"),
  `${JSON.stringify(Object.fromEntries(coverage), null, 2)}\n`,
);
const getTotal = (read: (binding: BindingCoverage) => number) =>
  [...coverage.values()].reduce((total, binding) => total + read(binding), 0);
console.log(
  `${parts.length} parts, ${names.size - inheritedCount} operators, ${getTotal((binding) => binding.implemented)} of ${getTotal((binding) => binding.members)} binding members`,
);
