import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vite-plus/test";
import { DIST_CLI } from "./cli-harness";
import { COMPONENTS, PASSING } from "./react-components";

const ELEMENTS = `interface Element extends React.ReactElement {}
    interface IntrinsicElements {
      button: { children?: React.ReactNode; onClick?: (event: React.MouseEvent) => void };
    }`;

const writeTypes = (reactMembers: string, globalMembers: string) => `export = React;
export as namespace React;
declare namespace React {
  interface ReactElement {
    type: unknown;
    props: unknown;
    key: string | null;
  }
  interface MouseEvent {
    detail: number;
  }
  type ReactNode = ReactElement | string | number | boolean | null | undefined;
  function useState<Value>(initial: Value): [Value, (value: Value) => void];
  ${reactMembers}
}
declare global {
  namespace JSX {
    ${globalMembers}
  }
}
`;

const OLDER_TYPES = writeTypes("", ELEMENTS);

const NEWER_TYPES = writeTypes(
  `namespace JSX {
    ${ELEMENTS}
  }`,
  "interface Element { nodeOfAnotherLibrary: string }",
);

const COUNTER = `import { useState } from "react";
export const Counter = () => {
  const [isOpen, setIsOpen] = useState(false);
  return <button onClick={() => setIsOpen(!isOpen)}>{isOpen ? "open" : "closed"}</button>;
};
`;

const SAVE = `export const Save = () => (
  <button
    onClick={() => {
      throw new Error("not saved");
    }}
  >
    Save
  </button>
);
`;

const TYPED_SAVE = `import type { MouseEvent } from "react";
const save = (event: MouseEvent) => {
  throw new Error(event.detail > 5 ? "clicked too often" : "not saved");
};
export const Save = () => <button onClick={save}>Save</button>;
`;

const PAGE_LAW = `export const hasButton = () => document.querySelector("button") !== null;
`;

const checkFile = (types: string, code: string) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-react-types-"));
  try {
    const installed = join(directory, "node_modules");
    const installedTypes = join(installed, "@types/react");
    mkdirSync(installedTypes, { recursive: true });
    for (const name of ["react", "react-dom"])
      symlinkSync(join(import.meta.dirname, "../../node_modules", name), join(installed, name));
    writeFileSync(
      join(installedTypes, "package.json"),
      JSON.stringify({ name: "@types/react", version: "18.0.0", types: "index.d.ts" }),
    );
    writeFileSync(join(installedTypes, "index.d.ts"), types);
    writeFileSync(join(installedTypes, "jsx-runtime.d.ts"), 'import "./";\n');
    copyFileSync(join(COMPONENTS, "tsconfig.json"), join(directory, "tsconfig.json"));
    writeFileSync(join(directory, "button.tsx"), code);
    const cli = spawnSync(
      process.execPath,
      [DIST_CLI, "-workers", "1", join(directory, "button.tsx")],
      { encoding: "utf8", env: { ...process.env, NODE_ENV: "production" } },
    );
    const output = cli.stdout + cli.stderr;
    return {
      isPassing: output.includes(PASSING),
      thrown: /^"(.* throws: .*)"$/m.exec(output)?.[1],
    };
  } finally {
    rmSync(directory, { recursive: true });
  }
};

const CLICKED = { isPassing: false, thrown: "click button 1 throws: Error: not saved" };

describe("a component whose @types/react declares only the global JSX", () => {
  it("is mounted in a file that needs those types", () => {
    expect(checkFile(OLDER_TYPES, COUNTER + PAGE_LAW)).toEqual({
      isPassing: true,
      thrown: undefined,
    });
  });

  it("gets its clicks in a file that names one of those types", () => {
    expect(checkFile(OLDER_TYPES, TYPED_SAVE)).toEqual(CLICKED);
  });

  it("gets its clicks in a file that needs none of them", () => {
    expect(checkFile(OLDER_TYPES, SAVE)).toEqual(CLICKED);
  });
});

describe("a component whose @types/react declares React.JSX", () => {
  it("gets its clicks beside another library's global JSX", () => {
    expect(checkFile(NEWER_TYPES, TYPED_SAVE)).toEqual(CLICKED);
  });
});
