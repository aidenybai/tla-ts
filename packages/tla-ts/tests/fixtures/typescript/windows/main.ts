import { limit } from "./lib/limit.ts";
import paths from "./paths.cjs";

const directory = process.cwd();
const seen = [
  process.argv[1],
  import.meta.filename,
  import.meta.dirname,
  paths.file,
  paths.directory,
].join();
const expected = [
  `${directory}\\main.ts`,
  `${directory}\\main.ts`,
  directory,
  `${directory}\\paths.cjs`,
  directory,
].join();
if (seen !== expected) throw new Error(`${seen} is not ${expected}`);

let count = 0;

export const add = () => {
  if (count < limit) count++;
};

export const isBounded = () => count <= limit;
