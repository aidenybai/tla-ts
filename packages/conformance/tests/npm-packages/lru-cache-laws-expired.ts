import { LRUCache } from "lru-cache";
import { TLA } from "tla";

TLA.forall(TLA.values(99, 100, 101), (wait: 99 | 100 | 101) => {
  const clock = { time: 1 };
  const cache = new LRUCache<string, number>({
    max: 1,
    ttl: 100,
    ttlResolution: 0,
    perf: { now: () => clock.time },
  });
  cache.set("ada", 7);
  clock.time += wait;
  return cache.has("ada") === wait < 100;
});
