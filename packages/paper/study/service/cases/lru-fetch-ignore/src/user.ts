import { LRUCache } from "lru-cache";
import { readName, writeName } from "#store";

const cache = new LRUCache<string, string>({
  max: 2,
  fetchMethod: () => readName(),
  ignoreFetchAbort: true,
});

export const getName = () => cache.fetch("user");

export const rename = async () => {
  if (await writeName("b")) cache.delete("user");
};
