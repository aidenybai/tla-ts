import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { DIST_CLI } from "./cli-harness";
import { COMPONENTS, PASSING } from "./react-components";

const MENU = `import { getState } from "click-position";
import { useState } from "react";

export function Menu() {
  const [text, setText] = useState("closed");
  return <button onClick={(event) => text === "closed" && setText(getState(event))}>{text}</button>;
}

export const neverOpens = () => document.querySelector("button")?.textContent !== "open";
`;

const checkMenu = (packageCode: string, menu = MENU, others: Record<string, string> = {}) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-react-packages-"));
  try {
    const installed = join(directory, "node_modules");
    mkdirSync(installed);
    for (const name of ["@types", "react", "react-dom"])
      symlinkSync(join(import.meta.dirname, "../../node_modules", name), join(installed, name));
    for (const [name, code] of Object.entries({ ...others, "click-position": packageCode })) {
      mkdirSync(join(installed, name));
      writeFileSync(
        join(installed, name, "package.json"),
        JSON.stringify({ name, version: "1.0.0", type: "module", main: "index.js" }),
      );
      writeFileSync(join(installed, name, "index.js"), code);
    }
    writeFileSync(
      join(installed, "click-position", "index.d.ts"),
      "export declare const getState: (event: { clientX: number }) => string;\nexport declare const usePress: (open: () => void) => void;\n",
    );
    copyFileSync(join(COMPONENTS, "tsconfig.json"), join(directory, "tsconfig.json"));
    writeFileSync(join(directory, "menu.tsx"), menu);
    const cli = spawnSync(
      process.execPath,
      [DIST_CLI, "-workers", "1", join(directory, "menu.tsx")],
      { encoding: "utf8", env: { ...process.env, NODE_ENV: "production" } },
    );
    const output = cli.stdout + cli.stderr;
    return {
      isPassing: output.includes(PASSING),
      stop: /^"(tla-ts can't[^"]*)"$/m.exec(output)?.[1],
      notes: output.split("\n").filter((line) => line.startsWith("tla-ts leaves out")),
    };
  } finally {
    rmSync(directory, { recursive: true });
  }
};

describe("a package that handles a mouse event", () => {
  const PRESSED = MENU.replace('closed");\n', 'closed");\n  usePress(() => setText("open"));\n')
    .replace("getState }", "getState, usePress }")
    .replace(/<button.*<\/button>/, "<button>{text}</button>");

  const PACKAGE = `import { useLayoutEffect } from "react";
export const getState = () => "open";
export const usePress = (open) =>
  useLayoutEffect(() => {
    document.addEventListener("pointerdown", open);
    return () => document.removeEventListener("pointerdown", open);
  });
`;

  it("hears it before a click", () => {
    expect(checkMenu(PACKAGE, PRESSED)).toEqual({ isPassing: false, stop: undefined, notes: [] });
  });

  it("hears none where the program doesn't use that code", () => {
    expect(
      checkMenu(
        PACKAGE.replace("= (open) =>", "= () => undefined;\nexport const useUnused = (open) =>"),
        PRESSED,
      ).isPassing,
    ).toBe(true);
  });
});

describe("a package that reads where a click happened", () => {
  it.each([
    ["(event) => (typeof event.clientX === 'number' ? 'open' : 'failed')"],
    ["(event) => (0 === event.clientX ? 'key' : 'mouse')"],
    ["(event) => { const left = event.clientX; return left ? 'open' : 'failed'; }"],
    ["({ clientX: left }) => (left !== 0 && 'open') || 'key'"],
  ])("stops the check at a click where it tests that with %s", (code) => {
    expect(checkMenu(`export const getState = ${code};\n`)).toEqual({
      isPassing: false,
      stop: "tla-ts can't run the browser's MouseEvent.clientX, which its DOM model leaves out",
      notes: [],
    });
  });

  it("is named by a line where it hands that on", () => {
    expect(
      checkMenu(
        "const isNumber = (value) => typeof value === 'number';\nexport const getState = (event) => (isNumber(event.clientX) ? 'open' : 'failed');\n",
      ),
    ).toEqual({
      isPassing: true,
      stop: undefined,
      notes: [
        "tla-ts leaves out where on the page a click happened: click-position reads clientX, and no check covers a branch that depends on where that is",
      ],
    });
  });

  it("is counted by the line after three others", () => {
    const others = ["area", "board", "canvas", "slider", "zoom"].map((name): [string, string] => [
      name,
      `export const get = (event) => Math.max(event.${name === "board" ? "pageY" : name === "zoom" ? "screenX" : "clientX"}, 0);\n`,
    ]);
    const code = `${others.map((other) => `import { get as ${other[0]} } from "${other[0]}";\n`).join("")}export const getState = (event) => (event === undefined ? ${others.map((other) => `${other[0]}(event)`).join(" + ")} : "failed");\n`;
    expect(checkMenu(code, MENU, Object.fromEntries(others)).notes).toEqual([
      "tla-ts leaves out where on the page a click happened: area, board, canvas, and 2 more read clientX and pageY, and no check covers a branch that depends on where that is",
    ]);
  });

  it("gets no line in a program that handles no click", () => {
    expect(
      checkMenu(
        "export const getState = (event) => (Math.max(event.clientX, 0) > 5 ? 'open' : 'failed');\n",
        MENU.replace("onClick=", "onPointerMove="),
      ),
    ).toEqual({ isPassing: true, stop: undefined, notes: [] });
  });

  it("gets no line where the program doesn't use that code", () => {
    expect(
      checkMenu(
        "export const getState = () => 'failed';\nexport const isAtStart = (event) => event.clientX === 0;\n",
      ),
    ).toEqual({ isPassing: true, stop: undefined, notes: [] });
  });
});
