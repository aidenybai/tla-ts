import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";

interface ChunkModule {
  exports: unknown;
}

const createChunkLoader = () => {
  const modules = new Map<string, ChunkModule>();
  const loadChunk = (path: string): unknown => {
    const loaded = modules.get(path);
    if (loaded !== undefined) return loaded.exports;
    const module: ChunkModule = { exports: {} };
    modules.set(path, module);
    const directory = dirname(path);
    new Function(
      "exports",
      "require",
      "module",
      "__filename",
      "__dirname",
      `${process.getBuiltinModule("node:fs").readFileSync(path, "utf8")}\n//# sourceURL=${pathToFileURL(path)}`,
    )(
      module.exports,
      (id: string) =>
        id.startsWith(".") ? loadChunk(join(directory, id)) : process.getBuiltinModule(id),
      module,
      path,
      directory,
    );
    return module.exports;
  };
  return loadChunk;
};

process.getBuiltinModule("node:fs").symlinkSync(process.execPath, process.argv[2]);
// V8 can't deserialize an error whose stack refers to Node's loader scripts.
Error.stackTraceLimit = 0;
// Node's snapshot builder gives its entry a require that loads only built-in modules.
createChunkLoader()(join(import.meta.dirname, "snapshot-start.cjs"));
