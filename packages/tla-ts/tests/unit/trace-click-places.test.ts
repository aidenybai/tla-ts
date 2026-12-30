import { describe, expect, it } from "vite-plus/test";
import { check, compile } from "../../src/index";
import { runMenu } from "./react-packages";

const MENU = `import { getState } from "click-position";
import { useState } from "react";

export function Menu() {
  const [text, setText] = useState("closed");
  const [count, setCount] = useState(0);
  return (
    <p>
      <button onClick={(event) => setText(getState(event))}>{text}</button>
      <button onClick={() => setCount(count + 1)}>{count}</button>
    </p>
  );
}
`;

const HANDS_ON =
  "const isNumber = (value) => typeof value === 'number';\nexport const getState = (event) => (isNumber(event.clientX) ? 'open' : 'failed');\n";

const getPage = (text: string, count: number) =>
  `<p><button>${text}</button><button>${count}</button></p>`;

const checkTrace = (packageCode: string, steps: Record<string, unknown>[], menu = MENU) => {
  const run = runMenu(menu, { "click-position": packageCode }, [
    { dom: getPage("closed", 0) },
    ...steps,
  ]);
  return {
    exitCode: run.exitCode,
    stop: /^TlaTraceError: (.*)$/m.exec(run.output)?.[1],
  };
};

const getStop = (step: number, name = "clientX") => ({
  exitCode: 75,
  stop: `tla-ts can't tell whether step ${step} of the trace can happen: at that step, the package click-position tests ${name}, and tla-ts leaves out where on the page a click happened`,
});

describe("a trace with a click whose place a package tests", () => {
  it.each(["failed", "open"])("stops where the page then shows %s", (text) => {
    expect(checkTrace(HANDS_ON, [{ dom: getPage(text, 0) }])).toEqual(getStop(1));
  });

  it.each([
    ["before", `import "number-test";\n${MENU}`],
    ["after", MENU],
  ])("stops at a test in a package loaded %s the one that reads the place", (_order, menu) => {
    const run = runMenu(
      menu,
      {
        "number-test": "export const isNumber = (value) => typeof value === 'number';\n",
        "click-position":
          "import { isNumber } from 'number-test';\nexport const getState = (event) => (isNumber(event.clientX) ? 'open' : 'failed');\n",
      },
      [{ dom: getPage("closed", 0) }, { dom: getPage("failed", 0) }],
    );
    expect(run.output).toContain("at that step, the package number-test tests clientX");
    expect(run.exitCode).toBe(75);
  });

  it.each(["PlaceTested", "TlaTsPlacePackages", "TlaTsPlaceTested", "TlaTsPlaceTypeof"])(
    "stops where the component exports a step named %s",
    (name) => {
      const menu = `${MENU}\nexport let place = "none";\nexport const ${name} = () => { place = "set"; };\n`;
      expect(checkTrace(HANDS_ON, [{ dom: getPage("failed", 0) }], menu)).toEqual(getStop(1));
    },
  );

  it("names the step of that click", () => {
    expect(
      checkTrace(HANDS_ON, [{ dom: getPage("closed", 1) }, { dom: getPage("open", 1) }]),
    ).toEqual(getStop(2));
  });

  it.each(["none", "number"])("stops at a later call that tests it and leaves %s", (place) => {
    expect(
      checkTrace(
        "let last;\nexport const getState = (event) => { if ('type' in event) { last = event.clientX; return 'open'; } return typeof last === 'number' ? 'number' : 'object'; };\n",
        [{ dom: getPage("open", 0) }, { action: "press", state: { place } }],
        `${MENU}\nexport let place = "none";\nexport const press = () => { place = getState(Object.create(null)); };\n`,
      ),
    ).toEqual(getStop(2));
  });

  it("passes where it never holds that click", () => {
    expect(
      checkTrace(HANDS_ON, [{ dom: getPage("closed", 1) }, { dom: getPage("closed", 2) }]),
    ).toEqual({ exitCode: 0, stop: undefined });
  });

  it("fails where an earlier step can't happen", () => {
    expect(
      checkTrace(HANDS_ON, [
        { event: "click button 3", dom: getPage("closed", 5) },
        { event: "click button 2", dom: getPage("open", 5) },
      ]),
    ).toEqual({ exitCode: 15, stop: undefined });
  });

  it.each([
    ["typeof", "(event) => (typeof event.clientX === 'number' ? 'open' : 'failed')", "clientX"],
    [
      "a comparison of a variable",
      "(event) => { const top = event.pageY; return top > 5 ? 'open' : 'failed'; }",
      "pageY",
    ],
    ["a condition", "({ screenX: left }) => (left ? 'open' : 'failed')", "screenX"],
    [
      "an error",
      "(event) => { if (!Number.isFinite(event.clientX)) throw new TypeError('no place'); return 'open'; }",
      "clientX",
    ],
    [
      "a case",
      "(event) => { switch (5) { case event.clientX: return 'failed'; default: return 'open'; } }",
      "clientX",
    ],
    [
      "a value that a generator resumes with",
      "(event) => { const steps = (function* () { return (yield) ? 'open' : 'failed'; })(); steps.next(); return steps.next(event.clientX).value; }",
      "clientX",
    ],
  ])("stops where the package tests it with %s", (_name, code, property) => {
    expect(checkTrace(`export const getState = ${code};\n`, [{ dom: getPage("open", 0) }])).toEqual(
      getStop(1, property),
    );
  });

  it("passes where the package asks for the type of an undeclared name", () => {
    expect(
      checkTrace(
        "export const getState = (event) => { const left = event.clientX; return typeof missing === 'object' ? 'failed' : 'open'; };\n",
        [{ dom: getPage("open", 0) }],
      ),
    ).toEqual({ exitCode: 0, stop: undefined });
  });

  it.each([
    ["open", 0],
    ["failed", 15],
  ])("is checked where the package only stores the place and shows %s", (text, exitCode) => {
    expect(
      checkTrace(
        "let last;\nexport const getState = (event) => { last = { left: event.clientX }; return event.clientX != null && last !== undefined ? 'open' : 'failed'; };\n",
        [{ dom: getPage(text, 0) }],
      ),
    ).toEqual({ exitCode, stop: undefined });
  });
});

describe("a step with a name that a trace of a component uses", () => {
  const compileStep = (name: string) =>
    compile({
      source: `let count = 0;\nexport const ${name} = () => { count = (count + 1) % 3; };\nexport const staysSmall = (): boolean => count < 2;\n`,
      fileName: "count.tla.ts",
    });

  it.each(["PlaceTest", "PlaceTestOf", "TlaTsPlaceTest"])(
    "keeps the name %s in a check without a trace",
    async (name) => {
      const result = await check(await compileStep(name));
      expect(result.violation?.trace[1].label).toMatch(new RegExp(`^${name} line `));
    },
  );

  it.each(["PlaceTest", "PlaceTestOf"])("is found where a trace names it %s", async (name) => {
    const result = await check({
      ...(await compileStep(name)),
      trace: [{ count: 0 }, { action: name, state: { count: 1 } }],
    });
    expect(result.status).toBe("success");
  });
});
