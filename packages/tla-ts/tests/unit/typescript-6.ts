import { createRequire } from "node:module";
import { dirname } from "node:path";

const require = createRequire(import.meta.url);

export const typescript6: typeof import("@typescript/typescript6") = require("@typescript/typescript6");

export const LIBRARY_DIRECTORY = dirname(
  createRequire(require.resolve("@typescript/typescript6")).resolve("@typescript/old/lib/lib.d.ts"),
);
