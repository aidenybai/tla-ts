import { writeFileSync } from "node:fs";
import { recordJsTlaHost } from "../src/typescript/spec/prepare";

writeFileSync(process.argv[3], JSON.stringify(recordJsTlaHost(process.argv[2])));
