import { runInNewContext } from "node:vm";
import ts from "@typescript/typescript6";
import { desugar } from "../../src/contracts/desugar";
import { TlaTypeScriptError } from "../../src/errors";
import { compileSymbolicProofSpec } from "../../src/typescript/symbolic/proof";

/** Whether the prover settles every contract of a program without a solver. */
export const isProved = (program: string) => {
  const source = desugar(`import { TLA } from "tla";\n${program}`, "spec.ts", "prove");
  try {
    const compiled = compileSymbolicProofSpec({ source, fileName: "spec.ts" });
    const claims = [
      ...compiled.source.matchAll(/\n\w+Contract\w*(?:\([^)]*\))? ==\n([\s\S]*?)\n\n/g),
    ];
    return claims.length > 0 && claims.every((claim) => claim[1].trim() === "TRUE");
  } catch (error) {
    if (error instanceof TlaTypeScriptError) return false;
    throw error;
  }
};

/** Whether a program's last contract holds in Node for the arguments that an expression makes. */
export const holdsInNode = (program: string, given: string): unknown => {
  const code = `"use strict";
const claims: any[] = [];
const TLA = {
  contract: (called: any, claim: any) => claims.push({ called, claim }),
  loopInvariant: () => undefined,
};
${program}
const args: any[] = ${given};
let exit: any;
try { exit = { ok: true, value: claims.at(-1).called(...args) }; } catch (error) { exit = { ok: false, error }; }
claims.at(-1).claim({ args, exit }) === true;`;
  const options = { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext };
  return runInNewContext(ts.transpile(code, options), { exports: {} });
};
