import { join } from "node:path";
import { recordJsTlaHost, writePreparedHost } from "../src/typescript/spec/prepare";

const host = recordJsTlaHost(join(import.meta.dirname, "../ecmascript"));
for (const directory of process.argv.slice(2)) writePreparedHost(directory, host);
