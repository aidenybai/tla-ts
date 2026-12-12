import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

const MOST_HOME_BYTES = 220_000;
const dist = new URL("../dist/", import.meta.url);
const readDist = (path: string) => readFileSync(new URL(path, dist));
const loaded = new Set(
  Array.from(
    readDist("index.html")
      .toString()
      .matchAll(/(?:(?:src|href)="|url\()\/([^"#)]+\.(?:js|css|svg))(?=["#)])/g),
    (match) => match[1],
  ),
);
for (const path of loaded) {
  if (!path.endsWith(".js")) continue;
  const directory = path.slice(0, path.lastIndexOf("/") + 1);
  for (const match of readDist(path)
    .toString()
    .matchAll(/(?:from|import)\s*"\.\/([^"]+\.js)"/g)) {
    loaded.add(directory + match[1]);
  }
}
const sizes = ["index.html", ...loaded].map((path) => ({
  path,
  bytes: gzipSync(readDist(path)).length,
}));
for (const size of sizes.toSorted((left, right) => right.bytes - left.bytes)) {
  console.log(`${size.bytes}\t${size.path}`);
}
const total = sizes.reduce((sum, size) => sum + size.bytes, 0);
console.log(
  `The home page loads ${total} B gzipped without fonts, of at most ${MOST_HOME_BYTES} B.`,
);
if (total > MOST_HOME_BYTES) process.exitCode = 1;
