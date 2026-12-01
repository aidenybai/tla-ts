import { join } from "node:path";
import { getRuntimeGraphs } from "../src/typescript/spec/prepare";
import { writeGraph } from "./write-graph";

let graphs: ReturnType<typeof getRuntimeGraphs> | undefined;
const getGraphs = () => (graphs ??= getRuntimeGraphs(join(import.meta.dirname, "../ecmascript")));
const isLeftOut = (file: string) => file.startsWith("js-tla-graph.");
writeGraph(process.argv.slice(2), "js-tla", () => getGraphs().runtime, isLeftOut);
writeGraph(process.argv.slice(2), "js-tla-extensions", () => getGraphs().extensions, isLeftOut);
