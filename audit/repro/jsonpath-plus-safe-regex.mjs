import { createRequire } from "node:module";

const require = createRequire(new URL("../lib-repro/package.json", import.meta.url));
const { JSONPath } = require("jsonpath-plus");

for (const length of [18, 22, 26]) {
  const path = `$[?(/^(a+)+$/.test('${"a".repeat(length)}!'))]`;
  const started = performance.now();
  const result = JSONPath({ path, json: [1] });
  console.log(
    `regex-filter length=${length}: ${(performance.now() - started).toFixed(1)} ms, results=${result.length}`,
  );
}
