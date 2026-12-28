import { setFlagsFromString } from "node:v8";
import { runCli } from "../../tla-ts/src/cli/run";
import { registerSanyStandardData } from "../../tla-ts/src/sany/standard-loader";
import { serveWorker } from "./worker";

setFlagsFromString("--no-sparkplug");
registerSanyStandardData(await import("../../tla-ts/src/sany/standard-data"));

serveWorker(runCli);
