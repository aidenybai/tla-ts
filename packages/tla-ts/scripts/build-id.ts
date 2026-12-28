import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";

const PACKAGE_DIRECTORY = join(import.meta.dirname, "..");

export const getBuildId = () => {
  const paths = ["src", "ecmascript"]
    .flatMap((directory) =>
      readdirSync(join(PACKAGE_DIRECTORY, directory), { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => relative(PACKAGE_DIRECTORY, join(entry.parentPath, entry.name))),
    )
    .concat("package.json")
    .toSorted();
  const hash = createHash("sha256");
  for (const path of paths) {
    const content = readFileSync(join(PACKAGE_DIRECTORY, path));
    hash.update(`${path}\0${content.byteLength}\0`).update(content);
  }
  return hash.digest("hex");
};
