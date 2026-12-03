import { join } from "node:path";
import { recordJsTlaHost, writePreparedHost } from "../src/typescript/spec/prepare";

const prepared = recordJsTlaHost(join(import.meta.dirname, "../ecmascript")).prepared;
for (const directory of process.argv.slice(2)) writePreparedHost(directory, prepared);
