import { parse, stringify } from "yaml";

const BYTES = new Uint8Array([1, 2, 3, 4]);

let start = 0;

export const view = (next: 0 | 1 | 2) => {
  start = next;
};

export const isViewKept = () =>
  parse(stringify(BYTES.subarray(start), { version: "1.1" }), { version: "1.1" }).length ===
  BYTES.length - start;
