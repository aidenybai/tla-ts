import type ts from "@typescript/typescript6";
import { TlaInvariantError } from "../errors";
import { prove, type ProofObligation } from "../prover/prove";
import {
  type ContractFormulas,
  createContractFormulas,
  describePrecondition,
} from "./contract-formula";
import { type Claim, proveContract } from "./execute";
import { createLowering } from "./lower";
import { type ContractModule } from "./program";
import { type Replay, replayContracts } from "./replay";
import { claimInitialState, createSpecification, type Section } from "./specification";
import { getStepNames, proveLiveness, proveSafety } from "./theorems";

export interface ContractFailure {
  message: string;
  path: string;
  line: number;
}

export interface ContractResult {
  name: string;
  kind: "init" | "action" | "invariant" | "liveness";
  status: "proved" | "failed" | "blocked";
  failures: readonly ContractFailure[];
  blockers: readonly string[];
}

export interface ContractReport {
  results: readonly ContractResult[];
  assumptions: readonly string[];
  replay: Replay;
}

export interface VerifyOptions {
  contractModule: ContractModule;
  workers?: number;
}

const MODULE_NAME = "Contract";

const isProved = (obligation: ProofObligation) =>
  obligation.status === "proved" || obligation.status === "trivial";

const getText = (sections: readonly Section[]) =>
  `${sections.map((section) => section.text).join("\n")}\n`;

const proveSections = async (sections: readonly Section[], workers: number | undefined) => {
  const lines = sections.map((section) => section.text.split("\n").length);
  const proof = await prove({ source: getText(sections), workers });
  const failed = new Set<Claim>();
  if (proof.missingProofCount > 0) {
    throw new TlaInvariantError("The generated proof leaves out a step");
  }
  for (const obligation of proof.obligations) {
    if (isProved(obligation)) continue;
    const line = Number(obligation.location.split(":")[0]);
    let end = 0;
    const index = lines.findIndex((count) => {
      end += count;
      return line <= end;
    });
    const claim = sections[index]?.claim;
    if (claim === undefined) {
      throw new TlaInvariantError(
        `The generated proof doesn't compose at ${obligation.location}: ${obligation.text}`,
      );
    }
    failed.add(claim);
  }
  return [...failed];
};

const getFailureAt = (message: string, node: ts.Node): ContractFailure => {
  const file = node.getSourceFile();
  return {
    message: message.replace(/\s+/g, " "),
    path: file.fileName,
    line: file.getLineAndCharacterOfPosition(node.getStart()).line + 1,
  };
};

const getAssumptions = (contractModule: ContractModule, formulas: ContractFormulas) => [
  "Numbers are integers, and no result passes 2^53",
  ...(contractModule.variables.some((variable) => variable.source !== undefined)
    ? ["Only this module's exported functions change its state"]
    : []),
  ...[...contractModule.contracts.values()].flatMap((contract) =>
    formulas
      .get(contract)
      .preconditions.map(
        (node) =>
          `Every caller of ${contract.subject.name} establishes ${describePrecondition(node)}`,
      ),
  ),
  ...contractModule.fairness.map(
    (fairness) =>
      `Something keeps calling ${fairness.contract.subject.name} ${fairness.operator === "SF" ? "if it can change the state again and again" : "while it can change the state"}`,
  ),
];

export const verifyContracts = async (options: VerifyOptions): Promise<ContractReport> => {
  const contractModule = options.contractModule;
  const lowering = createLowering(contractModule);
  const formulas = createContractFormulas(contractModule, lowering);
  const specification = createSpecification(contractModule, formulas);
  const stepNames = getStepNames(specification);
  const contracts = [...contractModule.contracts.values()];
  const droppedGuesses = new Map(contracts.map((contract) => [contract, new Set<string>()]));
  const createProofs = () =>
    contracts.map((contract) => ({
      contract,
      ...proveContract({
        contractModule,
        lowering,
        formulas,
        contract,
        stepName: stepNames.get(contract) ?? "",
        droppedGuesses: droppedGuesses.get(contract) ?? new Set(),
      }),
    }));
  const inferInvariants = async (first: ReturnType<typeof createProofs>) => {
    for (let proofs = first; ; proofs = createProofs()) {
      const failed = await proveSections(
        proveSafety(MODULE_NAME, contractModule, specification, [
          ...claimInitialState(contractModule, lowering, formulas),
          ...proofs.flatMap((proof) => proof.claims),
        ]),
        options.workers,
      );
      const wrong = failed.filter((claim) => claim.guess !== undefined);
      if (wrong.length === 0) return { proofs, failed };
      for (const claim of wrong) {
        const contract = contracts.find((found) => found.subject.name === claim.owner);
        if (contract !== undefined && claim.guess !== undefined) {
          droppedGuesses.get(contract)?.add(claim.guess);
        }
      }
    }
  };
  const [attempt, replay] = await Promise.all([
    inferInvariants(createProofs()),
    replayContracts(contractModule, formulas),
  ]);
  const proofs = attempt.proofs;
  const failures = new Map<string, ContractFailure[]>();
  const addFailure = (owner: string, failure: ContractFailure) => {
    const found = failures.get(owner) ?? [];
    const isRepeated = found.some(
      (other) => other.message === failure.message && other.line === failure.line,
    );
    if (!isRepeated) failures.set(owner, [...found, failure]);
  };
  for (const claim of attempt.failed) {
    addFailure(claim.owner, getFailureAt(claim.message, claim.node));
  }
  for (const proof of proofs) {
    const name = proof.contract.subject.name;
    if (proof.guesses === undefined || !failures.has(name)) continue;
    addFailure(
      name,
      getFailureAt(
        `tla-ts knows only this about the loop: ${[...proof.guesses].join(", ") || "nothing"}. Add what is missing with TLA.loopInvariant(${name}, …)`,
        proof.contract.subject.node,
      ),
    );
  }
  const init = contractModule.init;
  if (init !== undefined) {
    for (const variable of formulas.getOpenVariables(
      [init.lambda.body],
      formulas.getStateSymbols(init),
    )) {
      addFailure(
        "init",
        getFailureAt(`${init.name} doesn't say what ${variable.field} starts at`, init.node),
      );
    }
  }
  for (const contract of contracts) {
    if (!contract.subject.isWriting) continue;
    const formula = formulas.get(contract);
    for (const variable of formulas.getOpenVariables(formula.promises, formula.post)) {
      addFailure(
        contract.subject.name,
        getFailureAt(
          `${contract.definition.name} doesn't say what ${variable.field} becomes in every case: say what post.${variable.field} is`,
          contract.definition.node,
        ),
      );
    }
  }
  const counterexample = replay.counterexample;
  if (counterexample !== undefined) {
    const broken = contracts.find((contract) => contract.subject.name === counterexample.owner);
    addFailure(
      counterexample.owner,
      getFailureAt(
        `A run of the module breaks ${(broken?.definition ?? init)?.name}: ${counterexample.text}`,
        broken?.subject.node ?? contractModule.subjectFile,
      ),
    );
  }
  const uncovered = [...contractModule.functions.values()].filter(
    (moduleFunction) =>
      moduleFunction.isExported &&
      moduleFunction.isWriting &&
      !contractModule.contracts.has(moduleFunction.symbol),
  );
  for (const moduleFunction of uncovered) {
    addFailure(
      moduleFunction.name,
      getFailureAt(
        `${moduleFunction.name} changes the state and has no contract: export const … = TLA.contract(${moduleFunction.name}, …)`,
        moduleFunction.node,
      ),
    );
  }
  const results = new Map<string, ContractResult>();
  const addResult = (name: string, kind: ContractResult["kind"], needed: readonly string[]) => {
    const found = failures.get(name) ?? [];
    const blockers = needed.filter((other) => results.get(other)?.status !== "proved");
    results.set(name, {
      name,
      kind,
      status: found.length > 0 ? "failed" : blockers.length > 0 ? "blocked" : "proved",
      failures: found,
      blockers,
    });
  };
  if (init !== undefined) addResult("init", "init", []);
  for (const moduleFunction of uncovered) addResult(moduleFunction.name, "action", []);
  const pending = new Set(proofs);
  while (pending.size > 0) {
    const ready = [...pending].filter((proof) =>
      [...proof.dependencies].every((dependency) => results.has(dependency.name)),
    );
    for (const proof of ready.length === 0 ? pending : ready) {
      pending.delete(proof);
      addResult(
        proof.contract.subject.name,
        "action",
        [...proof.dependencies].map((dependency) => dependency.name),
      );
    }
  }
  const established = [...results.keys()];
  for (const invariant of contractModule.invariants) {
    addResult(invariant.name, "invariant", established);
  }
  const reachable = [...results.keys()];
  for (const [index, property] of contractModule.liveness.entries()) {
    const proved = new Set(
      [...results.values()]
        .filter((result) => result.kind === "liveness" && result.status === "proved")
        .map((result) => result.name),
    );
    const attempts = proveLiveness(
      MODULE_NAME,
      contractModule,
      lowering,
      specification,
      index,
      proved,
    );
    let claim: Claim | undefined;
    for (const attempt of attempts) {
      claim = (await proveSections(attempt, options.workers)).at(0);
      if (claim === undefined) break;
    }
    if (claim !== undefined || attempts.length === 0) {
      addFailure(
        property.name,
        getFailureAt(
          claim?.message ??
            `${property.name} needs fairness: without it, the module may never take another step`,
          property.node,
        ),
      );
    }
    addResult(property.name, "liveness", reachable);
  }
  return {
    results: [...results.values()],
    assumptions: getAssumptions(contractModule, formulas),
    replay,
  };
};
