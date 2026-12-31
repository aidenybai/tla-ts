import ts from "@typescript/typescript6";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { typescript6 } from "./typescript-6";

const SOURCE_DIRECTORY = join(import.meta.dirname, "../../src");

const getMember = (value: unknown, name: string): unknown =>
  typeof value === "object" && value !== null ? Reflect.get(value, name) : undefined;

const getMissingNames = (text: string) => {
  const aliases = [...text.matchAll(/const (\w+) = ts\.(\w+);/g)];
  const read = [
    ...[...text.matchAll(/\bts\.(\w+)(?:\s*\.(\w+))?/g)].map((match) => [match[1], match[2]]),
    ...aliases.flatMap((alias) =>
      [...text.matchAll(new RegExp(`\\b${alias[1]}\\s*\\.(\\w+)`, "g"))].map((match) => [
        alias[2],
        match[1],
      ]),
    ),
  ];
  return read
    .filter((names) => {
      const [known, given] = [typescript6, ts].map((compiler) => {
        const value = getMember(compiler, names[0]);
        return names[1] === undefined || typeof value !== "object"
          ? value
          : getMember(value, names[1]);
      });
      return known !== undefined && given === undefined;
    })
    .map((names) => names.join("."));
};

// The types come from TypeScript 6, so a name that tsrs lacks is undefined without a type error.
it("has every name of TypeScript 6 that the source reads", () => {
  const missing = readdirSync(SOURCE_DIRECTORY, { recursive: true, encoding: "utf8" })
    .filter((path) => path.endsWith(".ts") && !path.startsWith("tsrs"))
    .map((path) => readFileSync(join(SOURCE_DIRECTORY, path), "utf8"))
    .filter((text) => text.includes('from "@typescript/typescript6"'))
    .flatMap(getMissingNames);
  expect(missing).toEqual([]);
});
