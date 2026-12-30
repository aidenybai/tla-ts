import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { parseConfig } from "../../src/config";
import { createEnvironment } from "../../src/environment";

const MODULES = ["ESBigNat", "ESNumber", "ESNames", "JS", "DOM", "Worker"];

const PROGRAM_OPERATORS = `CharacterUnits == Empty
PositionFile(pos) == Empty
HostFileLocation(file) == Empty
VisitFrame(s, t, frame, r) == Empty
WalkFrames(s, t, e, pos, r) == Empty
TraceTop(t) == Empty
TraceFrames(t, isText) == Empty
`;

const readModule = (name: string) => {
  const text = readFileSync(join(import.meta.dirname, "../../ecmascript", `${name}.tla`), "utf8");
  return name === "JS" ? text.replace(/^====/m, () => `${PROGRAM_OPERATORS}====`) : text;
};

it("defines each name of the web modules once, and every name that they use", () => {
  const link = () =>
    createEnvironment(parseConfig("CONSTANTS None = None Empty = Empty Absent = Absent"), {
      source: "---- MODULE Whole ----\nEXTENDS Worker\n====",
      loadModule: (name) => (MODULES.includes(name) ? readModule(name) : undefined),
      print: () => {},
      files: {
        readFile: undefined,
        writeFile: undefined,
        appendFile: undefined,
        makeDirectory: undefined,
      },
    });
  expect(link).not.toThrow();
});
