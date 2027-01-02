import { setFlagsFromString } from "node:v8";
import { registerSanyStandardData } from "../../tla-ts/src/sany/standard-loader";
import { serveWorker } from "./worker";

setFlagsFromString("--no-sparkplug");
registerSanyStandardData(await import("../../tla-ts/src/sany/standard-data"));

const checks = await import("../../tla-ts/src/cli/run");
const proofs = await import("../../tla-ts/src/cli/tlapm");

serveWorker(() => (process.argv[2] === "tlapm" ? proofs.runCli() : checks.runCli()));
