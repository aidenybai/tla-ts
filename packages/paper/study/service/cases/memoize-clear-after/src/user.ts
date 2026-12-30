import pMemoize, { pMemoizeClear } from "p-memoize";
import { readName, writeName } from "#store";

const load = pMemoize(async () => readName());

export const getName = () => load();

export const rename = async () => {
  if (await writeName("b")) pMemoizeClear(load);
};
