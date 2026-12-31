// Bundles tla's CLI twice: `main` with TypeScript 6 and `tsrs` with typescript.ts in its place.
import { join } from "node:path";

const PACKAGE = join(import.meta.dirname, "../..");
for (const name of ["main", "tsrs"])
  for (const entrypoints of [["cli", "parallel-worker", "successor-supervisor", "successor-worker", "typed-tier-worker"].map((entry) => join(PACKAGE, `src/${entry}.ts`)), [join(import.meta.dirname, "compile-all.ts")]]) {
  const built = await Bun.build({
    entrypoints,
    outdir: join(process.argv[2], name),
    target: "node",
    packages: "external",
    splitting: true,
    plugins: [{
      name: "typescript",
      setup: (build) => {
        if (name === "tsrs") build.onResolve({ filter: /^@typescript\/typescript6$/ }, () => ({ path: join(import.meta.dirname, "typescript.ts") }));
      },
    }],
  });
  if (!built.success) throw new AggregateError(built.logs, `Can't bundle ${name}`);
}
