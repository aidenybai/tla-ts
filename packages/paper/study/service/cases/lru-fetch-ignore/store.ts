import { request } from "tla-ts:io";

let name = "a";
let writes = 0;

export const readName = async () => {
  const value = await request("read", () => name);
  await request("respond", () => undefined);
  return value;
};

export const writeName = (value: string) =>
  request("write", () => {
    if (writes === 1) return false;
    writes += 1;
    name = value;
    return true;
  });
