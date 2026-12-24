import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { SpecificationError } from "./errors";
import { readStyleData } from "./web-css";
import { readWebIdl, writeWebTables } from "./dom-idl";
import {
  ECMASCRIPT_DIRECTORY,
  MODEL_PATTERN,
  OPERATOR_PATTERN,
  readParts,
  SLOTS_PATTERN,
  writeModule,
} from "./tla-modules";

const DOM_DIRECTORY = join(ECMASCRIPT_DIRECTORY, "dom");
const WORKER_DIRECTORY = join(ECMASCRIPT_DIRECTORY, "worker");

const interfacesDirectory = process.argv[2];
if (interfacesDirectory === undefined) {
  throw new SpecificationError("Usage: build-dom <wpt>/interfaces");
}

const domParts = readParts(DOM_DIRECTORY);
const workerParts = readParts(WORKER_DIRECTORY);
const parts = [...domParts, ...workerParts];
const implemented = new Set(
  parts.flatMap((text) => [...text.matchAll(OPERATOR_PATTERN)].map((match) => match[1])),
);
const idl = readWebIdl(interfacesDirectory);
const slots = new Map(
  parts
    .flatMap((text) => [...text.matchAll(SLOTS_PATTERN)])
    .map((match) => [match[1], new Set([...match[2].matchAll(/"(\w+)"/g)].map((name) => name[1]))]),
);
const models = new Map(
  parts
    .flatMap((text) => [...text.matchAll(MODEL_PATTERN)])
    .map((match): [string, string] => [match[1], match[2]]),
);
const tables = writeWebTables(
  idl,
  implemented,
  slots,
  models,
  readStyleData(),
  new Set(
    workerParts.flatMap((text) =>
      [...text.matchAll(OPERATOR_PATTERN)].map((match) => match[1].split("_")[0]),
    ),
  ),
);

const SHEETS = [
  { name: "CssHtmlSheet", file: "html.css" },
  { name: "CssQuirksSheet", file: "html-quirks.css" },
  { name: "CssHintSheet", file: "html-hints.css" },
  { name: "CssSvgSheet", file: "svg.css" },
];
const sheets = SHEETS.map(
  (sheet) =>
    `${sheet.name} == N(${JSON.stringify(readFileSync(join(DOM_DIRECTORY, sheet.file), "utf8").replaceAll(/\s+/g, " "))})`,
).join("\n");

const names = new Set<string>();
writeModule(
  {
    name: "DOM",
    base: "JS",
    origin: "scripts/build-dom.ts from the files in dom and the standards' IDL",
    sources: [tables.dom, sheets, ...domParts],
  },
  names,
);
writeModule(
  {
    name: "Worker",
    base: "DOM",
    origin: "scripts/build-dom.ts from the files in worker and the standards' IDL",
    sources: [tables.worker, ...workerParts],
  },
  names,
);

interface SpecCoverage {
  members: number;
  implemented: number;
  missing: string[];
  unreachable: string[];
}

const UNREACHABLE = new Map([
  ["ContactAddress", "the host has no contacts"],
  ["FontData", "the host tells of no local fonts"],
  ["Gamepad", "the host has no gamepad"],
  ["GamepadButton", "the host has no gamepad"],
  ["GamepadHapticActuator", "the host has no gamepad"],
  ["HIDDevice", "the host has no HID device"],
  ["MIDIOutput", "the host has no MIDI port"],
  ["MIDIPort", "the host has no MIDI port"],
  ["PresentationConnection", "the host has no second display"],
  ["PresentationConnectionList", "the host has no second display"],
  ["PresentationReceiver", "the host has no second display"],
  ["SerialPort", "the host has no serial port"],
]);

const missing = new Set(
  tables.members.filter((member) => !member.isImplemented).map((member) => member.key),
);
const known = new Set(tables.members.map((member) => member.key));
const coverage = new Map<string, SpecCoverage>();
for (const member of idl.declared) {
  const spec = coverage.get(member.spec) ?? {
    members: 0,
    implemented: 0,
    missing: [],
    unreachable: [],
  };
  coverage.set(member.spec, spec);
  spec.members += 1;
  const reason = UNREACHABLE.get(member.key.slice(0, member.key.indexOf(".")));
  if (known.has(member.key) && !missing.has(member.key)) spec.implemented += 1;
  else if (reason !== undefined) spec.unreachable.push(`${member.key}: ${reason}`);
  else if (!spec.missing.includes(member.key)) spec.missing.push(member.key);
}
writeFileSync(
  join(import.meta.dirname, "../tests/conformance/dom-members.json"),
  `${JSON.stringify(Object.fromEntries(coverage), null, 2)}\n`,
);
const getTotal = (read: (spec: SpecCoverage) => number) =>
  [...coverage.values()].reduce((total, spec) => total + read(spec), 0);
console.log(
  `${parts.length} parts, ${names.size} operators, ${getTotal((spec) => spec.implemented)} of ${getTotal((spec) => spec.members)} members`,
);
