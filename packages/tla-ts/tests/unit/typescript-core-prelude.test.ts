import ts from "@typescript/typescript6";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vite-plus/test";
import { createCorePrelude } from "../../scripts/core-prelude";
import { fileSystem } from "../../src/file-system";
import { CORE_PRELUDE, OMITTED_MEMBERS } from "../../src/typescript/core-prelude";
import { createProgram } from "../../src/typescript/program";
import { runCli, runNode } from "./typescript-cli-harness";

describe("the small library for a file in a tsconfig.json project", () => {
  it("is what TypeScript's own library declares", () => {
    expect({ text: CORE_PRELUDE.text, omittedMembers: OMITTED_MEMBERS }).toEqual(
      createCorePrelude(),
    );
  });

  it("has no error of its own", () => {
    const options: ts.CompilerOptions = { noLib: true, strict: true, types: [] };
    const file = ts.createSourceFile(
      CORE_PRELUDE.path,
      CORE_PRELUDE.text,
      ts.ScriptTarget.ESNext,
      false,
    );
    const program = ts.createProgram({
      rootNames: [CORE_PRELUDE.path],
      options,
      host: {
        ...ts.createCompilerHost(options),
        getSourceFile: (fileName) => (fileName === CORE_PRELUDE.path ? file : undefined),
      },
    });
    expect(ts.getPreEmitDiagnostics(program).map((diagnostic) => diagnostic.messageText)).toEqual(
      [],
    );
  });
});

describe("the library that a file reads", () => {
  it.each([
    ["a class named as a global", "class Date {}\nexport const made = new Date();"],
    ["a parameter named as a global", "export const read = (process: string) => process.length;"],
    ["a loop variable named as a global", "for (const URL of ['a']) console.log(URL.length);"],
    ["the arguments of a function", "export function first(size: number) { return arguments[0]; }"],
    ["a field named as a global", "const box = { Date: 1 };\nexport const day = box.Date;"],
    ["globalThis", "export const size = globalThis.parseInt('1');"],
    ["process without types for Node", "process.exit(0);"],
  ])("is the small one for %s", (_title, source) => {
    expect(createProgram(source, "/model.ts").options.noLib).toBe(true);
  });

  it.each([
    ["a call of a global", "setTimeout(() => {}, 1);"],
    ["a global as an argument", "console.log(Date);"],
    ["a class of the host", "export const made = new Date();"],
    ["a member of a global", "export const now = performance.now();"],
    [
      "a global beside a field of its name",
      "const box = { a: Date };\nexport const now = Date.now();",
    ],
  ])("is the full one for %s", (_title, source) => {
    expect(createProgram(source, "/model.ts").options.noLib).not.toBe(true);
  });
});

interface Model {
  title: string;
  setup: string;
  type: string;
  value: string;
}

const MODELS: Model[] = [
  {
    title: "a method of String",
    setup: 'const last = "ab".at(2);',
    type: "typeof last",
    value: "undefined",
  },
  {
    title: "a method of String under @ts-ignore",
    setup: '// @ts-ignore\nconst last = "ab".at(2);',
    type: "typeof last",
    value: "undefined",
  },
  {
    title: "a function's name",
    setup: "const label = (() => 1).name;",
    type: "typeof label",
    value: '""',
  },
  {
    title: "the literal that Object.freeze keeps",
    setup: 'const mode = Object.freeze({ kind: "on" });',
    type: "typeof mode.kind",
    value: '"on"',
  },
  {
    title: "what Object.assign copies from a second source",
    setup: "const mode = Object.assign({}, { isOn: true }, { size: 1 });",
    type: "typeof mode.isOn",
    value: "false",
  },
  {
    title: "whether a String has a method that the small library omits",
    setup: "type Localized = string extends { toLocaleString(): string } ? 1 | 2 : 1;",
    type: "Localized",
    value: "2",
  },
  {
    title: "a generic type's keys",
    setup: "type Keys<Value> = Extract<keyof Value, string>;",
    type: "Keys<number>",
    value: '["toLocale", "String"].join("")',
  },
  {
    title: "the keys of Math",
    setup: "",
    type: "Extract<keyof Math, string>",
    value: '"log"',
  },
];

describe("a model in a tsconfig.json project that types a parameter by", () => {
  let directory = "";

  beforeEach(() => {
    directory = fileSystem.mkdtempSync(join(tmpdir(), "tla-ts-core-prelude-"));
    fileSystem.writeFileSync(join(directory, "package.json"), '{"type":"module"}');
    fileSystem.writeFileSync(
      join(directory, "tsconfig.json"),
      '{"compilerOptions":{"strict":true}}',
    );
  });

  afterEach(() => {
    fileSystem.rmSync(directory, { recursive: true });
  });

  it.each(
    MODELS.flatMap((model) => [
      { ...model, step: 1, status: 12 },
      { ...model, step: 0, status: 0 },
    ]),
  )("$title, where the step adds $step", (model) => {
    fileSystem.writeFileSync(
      join(directory, "main.ts"),
      `${model.setup}
let count = 0;
export const pick = (value: ${model.type}) => {
  if (value === ${model.value}) count = ${model.step};
};
export const isZero = (): boolean => count === 0;
`,
    );
    fileSystem.writeFileSync(
      join(directory, "probe.mjs"),
      `import { isZero, pick } from "./main.ts";\npick(${model.value});\nconsole.log(isZero());\n`,
    );
    expect(runNode(directory, "probe.mjs").stdout.trim()).toBe(String(model.status === 0));
    const result = runCli(directory, ["main.ts"]);
    expect(result.status).toBe(model.status);
    expect(result.stdout).toContain(
      model.status === 0 ? "No error has been found" : "Invariant isZero is violated",
    );
  });
});
