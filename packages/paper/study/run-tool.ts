import { execFileSync, spawn, spawnSync } from "node:child_process";

const listDescendants = (root) => {
  const rows = execFileSync("ps", ["-axo", "pid=,ppid="], { encoding: "utf8" })
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number));
  const found = [root];
  for (const parent of found) for (const row of rows) if (row[1] === parent) found.push(row[0]);
  return found;
};

export const runTool = (args, cwd, timeout, environment = process.env) =>
  new Promise((resolve, reject) => {
    const began = performance.now();
    const child = spawn(process.execPath, args, { cwd, env: environment });
    let isTimedOut = false;
    let stdout = "";
    let stderr = "";
    child.stdout.setEncoding("utf8").on("data", (chunk) => (stdout += chunk));
    child.stderr.setEncoding("utf8").on("data", (chunk) => (stderr += chunk));
    // HACK: a check or a proof of a faulty program can run forever.
    const timer = setTimeout(() => {
      isTimedOut = true;
      spawnSync("kill", ["-9", ...listDescendants(child.pid).map(String)]);
    }, timeout);
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({
        exit: isTimedOut ? "timeout" : code,
        stdout,
        stderr,
        text: stdout + stderr,
        ms: performance.now() - began,
      });
    });
  });
