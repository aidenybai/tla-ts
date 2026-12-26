import { Console } from "node:console";

interface WorkerRequest {
  directory: string;
  command: string[];
}

const captureOutput = (chunks: Buffer[]) => (chunk: string | Uint8Array) => {
  chunks.push(Buffer.from(chunk));
  return true;
};

export const serveWorker = (run: () => void | Promise<void>) => {
  const directory = process.cwd();
  // Bun's console writes to the descriptors itself, past process.stdout.write.
  if (process.versions.bun !== undefined)
    globalThis.console = new Console(process.stdout, process.stderr);
  process.on("message", async (request: WorkerRequest) => {
    process.chdir(request.directory);
    process.argv = [
      process.execPath,
      ...request.command.slice(1 + process.execArgv.length).map(String),
    ];
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    process.stdout.write = captureOutput(stdout);
    process.stderr.write = captureOutput(stderr);
    process.exitCode = 0;
    await run();
    process.chdir(directory);
    process.send?.({
      exit: process.exitCode,
      stdout: Buffer.concat(stdout).toString("utf8"),
      stderr: Buffer.concat(stderr).toString("utf8"),
    });
  });
};
