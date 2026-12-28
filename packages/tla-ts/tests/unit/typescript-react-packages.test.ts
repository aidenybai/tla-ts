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

const checkMenu = (packageCode: string, menu = MENU) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-react-packages-"));
  try {
    const installed = join(directory, "node_modules");
    const written = join(installed, "click-position");
    mkdirSync(written, { recursive: true });
    for (const name of ["@types", "react", "react-dom"])
      symlinkSync(join(import.meta.dirname, "../../node_modules", name), join(installed, name));
    writeFileSync(
      join(written, "package.json"),
      JSON.stringify({
        name: "click-position",
        version: "1.0.0",
        type: "module",
        main: "index.js",
      }),
    );
    writeFileSync(join(written, "index.js"), packageCode);
    writeFileSync(
      join(written, "index.d.ts"),
      "export declare const getState: (event: { clientX: number }) => string;\n",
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
