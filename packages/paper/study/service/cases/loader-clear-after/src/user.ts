import DataLoader from "dataloader";
import { readName, writeName } from "#store";

const loader = new DataLoader<string, string>(async (keys) => {
  const name = await readName();
  return keys.map(() => name);
});

export const getName = () => loader.load("user");

export const rename = async () => {
  if (await writeName("b")) loader.clear("user");
};
