import { runSmtlibScript } from "../../src/prover/smt/solver/smtlib-script";

export const runSmtlib = (lines: string[], timeLimitMs: number) => {
  const output: string[] = [];
  runSmtlibScript(lines.join("\n"), { timeLimitMs }, (line) => output.push(line));
  return output;
};
