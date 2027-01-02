import type { FileSystem } from "./json";

export const runWithScratchFiles = <Result>(files: FileSystem, run: () => Result) => {
  const original = { ...files };
  const scratch = new Map<string, Uint8Array>();
  const readFile = (path: string) => scratch.get(path) ?? original.readFile?.(path);
  const encoder = new TextEncoder();
  files.readFile = readFile;
  files.writeFile = (path, content) => {
    scratch.set(path, typeof content === "string" ? encoder.encode(content) : content);
  };
  files.appendFile = (path, content) => {
    const text = readFile(path) ?? new Uint8Array();
    const added = encoder.encode(content);
    const bytes = new Uint8Array(text.length + added.length);
    bytes.set(text);
    bytes.set(added, text.length);
    scratch.set(path, bytes);
  };
  files.makeDirectory = undefined;
  try {
    return run();
  } finally {
    Object.assign(files, original);
  }
};
