import { execFile } from "node:child_process";

export const runTool = (args, cwd, timeout) =>
  new Promise((resolve) => {
    const began = performance.now();
    execFile(
      process.execPath,
      args,
      { cwd, timeout, killSignal: "SIGKILL", maxBuffer: 1 << 28 },
      (error, stdout, stderr) =>
        resolve({
          exit: error ? (error.code ?? "timeout") : 0,
          text: stdout + stderr,
          ms: performance.now() - began,
        }),
    );
  });
