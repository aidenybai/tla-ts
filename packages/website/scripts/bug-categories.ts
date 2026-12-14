import type { BugCategory } from "../src/lib/site-data";

export const BUG_CATEGORIES = new Map<string, BugCategory>([
  ["tough-cookie", "security"],
  ["es-toolkit-clone-proto", "security"],
  ["rfdc-proto", "security"],
  ["next-network-path", "security"],
  ["nanoid", "performance"],
  ["readable-stream", "performance"],
]);
