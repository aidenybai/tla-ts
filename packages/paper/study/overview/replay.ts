import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
const drain = () => new Promise((resolve) => setImmediate(resolve));
const load = async (variant) => {
  const directory = mkdtempSync(join(import.meta.dirname, "replay-"));
  mkdirSync(join(directory, "src"));
  writeFileSync(join(directory, "package.json"), '{"type":"module"}');
  writeFileSync(
    join(directory, "server.ts"),
    "let saved = 0;\nexport const open: (() => void)[] = [];\nexport const put = (value: number) => new Promise<void>((resolve) => open.push(() => { saved = value; resolve(); }));\nexport const getSaved = () => saved;\n",
  );
  writeFileSync(
    join(directory, "src/editor.ts"),
    readFileSync(join(import.meta.dirname, variant, "src/editor.ts"), "utf8").replace(
      "#server",
      "../server.ts",
    ),
  );
  const editor = await import(join(directory, "src/editor.ts"));
  const server = await import(join(directory, "server.ts"));
  rmSync(directory, { recursive: true });
  return { editor, server };
};
for (const variant of ["async", "async-fixed", "async-queue"]) {
  const first = await load(variant);
  void first.editor.save();
  await drain();
  first.editor.edit(1);
  first.server.open.shift()();
  await drain();
  const second = await load(variant);
  void second.editor.save();
  await drain();
  second.editor.edit(1);
  void second.editor.save();
  await drain();
  const open = second.server.open.length;
  second.server.open.pop()();
  await drain();
  while (second.server.open.length) {
    second.server.open.shift()();
    await drain();
  }
  console.log(
    variant,
    "trace 1: clean means saved =",
    first.editor.isCleanSaved(),
    "| trace 2: open requests",
    open,
    "saved",
    second.server.getSaved(),
    "clean means saved =",
    second.editor.isCleanSaved(),
  );
}
