import { setFlagsFromString } from "node:v8";
import { runCli } from "../../tla-ts/src/cli/run";
import { registerSanyStandardData } from "../../tla-ts/src/sany/standard-loader";

interface ExpressionRun {
  directory: string;
  args: string[];
}

const directory = process.cwd();
setFlagsFromString("--no-sparkplug");
registerSanyStandardData(await import("../../tla-ts/src/sany/standard-data"));

process.on("message", async (run: ExpressionRun) => {
  process.chdir(run.directory);
  process.argv = [process.execPath, ...run.args];
  const output: Buffer[] = [];
  process.stdout.write = (chunk: string | Uint8Array) => {
    output.push(Buffer.from(chunk));
    return true;
  };
  await runCli();
  process.chdir(directory);
  process.send?.({ exit: process.exitCode, stdout: Buffer.concat(output).toString("utf8") });
  process.exitCode = 0;
});
