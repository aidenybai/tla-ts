import type { BugCategory } from "../src/lib/site-data";

export const BUG_CATEGORIES = new Map<string, BugCategory>([
  ["tough-cookie", "security"],
  ["es-toolkit-clone-proto", "security"],
  ["rfdc-proto", "security"],
  ["next-network-path", "security"],
  ["ini-prototype-pollution", "security"],
  ["minimist-prototype-pollution", "security"],
  ["set-value-prototype-pollution", "security"],
  ["unflatten-prototype-pollution", "security"],
  ["marked-disallowed-raw-html", "security"],
  ["path-to-regexp", "security"],
  ["js-yaml-deep-load-overflow", "security"],
  ["assign-deep-prototype-pollution", "security"],
  ["deep-extend-prototype-pollution", "security"],
  ["jws-malformed-token-typeerror", "security"],
  ["qs", "security"],
  ["nanoid", "performance"],
  ["readable-stream", "performance"],
  ["fast-toml-quoted-key-escapes", "performance"],
  ["memoizee", "performance"],
  ["valtio", "performance"],
]);
