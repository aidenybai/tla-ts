import { basename, dirname, join } from "node:path";
import { writeSpecModules } from "../contracts/module-writer";
import { isContractProgram } from "../contracts/program";
import { TlaTypeScriptError } from "../errors";
import { EXIT_STATUS } from "../exit-codes";
import { fileSystem } from "../file-system";
import { isSpecificationFile, readLanguageFile } from "./contracts";
import { TRANSLATE_COMMAND } from "./options";

const MARK = "\\* Written by tla translate\n";

const translate = (path: string) => {
  if (!isSpecificationFile(path)) {
    throw new TlaTypeScriptError(`${path} isn't a .tla.ts file that imports TLA`);
  }
  const program = readLanguageFile(path);
  if (isContractProgram(program)) {
    throw new TlaTypeScriptError(
      `${path} holds contracts of a TypeScript module: tla translate writes specifications`,
    );
  }
  const outputs = Array.from(writeSpecModules(program), (written) => ({
    path: join(dirname(path), `${written[0]}.tla`),
    text: `${MARK}${written[1]}`,
  }));
  const kept = outputs.find(
    (output) =>
      fileSystem.existsSync(output.path) &&
      !fileSystem.readFileSync(output.path, "utf8").startsWith(MARK),
  );
  if (kept !== undefined) {
    throw new TlaTypeScriptError(
      `${kept.path} exists and tla translate didn't write it: move it or delete it first`,
    );
  }
  for (const output of outputs) {
    fileSystem.writeFileSync(output.path, output.text);
    console.log(`Wrote ${basename(output.path)}`);
  }
};

export const runTranslate = (args: string[]) => {
  const parsed = TRANSLATE_COMMAND.parse(args);
  if (parsed.positionals.length === 0 || parsed.unknown.length > 0) {
    throw new TlaTypeScriptError(`Usage: ${TRANSLATE_COMMAND.usage}`);
  }
  for (const path of parsed.positionals) translate(path);
  return EXIT_STATUS.success;
};
