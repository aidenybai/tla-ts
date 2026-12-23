import type { ModelConfig } from "../../config";
import { getDefinitionNameTable } from "../../lazy-body";
import type { PreparedModule } from "../../tlc/order";

export const AGENT_REPLACEMENTS = new Map([
  ["HostAgentSuspend", "AgentSuspend"],
  ["AtomicsBuiltin", "AgentAtomicsBuiltin"],
  ["BlockWaiter", "AgentBlockWaiter"],
  ["WaiterBuffer", "AgentWaiterBuffer"],
  ["BufferBlock", "AgentBlock"],
  ["SetBufferBlock", "AgentSetBlock"],
]);

export const EVAL_REPLACEMENTS = new Map([
  ["PerformEval", "EvalPerform"],
  ["CreateDynamicFunction", "DynamicFunctionCreate"],
]);

export const getReplacementLines = (replacements: ReadonlyMap<string, string>) =>
  [...replacements].map((entry) => `CONSTANT ${entry[0]} <- ${entry[1]}`);

const isGeneratedReplacement = (name: string, target: string) =>
  target === `Program${name}` ||
  target === `Stub${name}` ||
  target === `Model${name}` ||
  target === (AGENT_REPLACEMENTS.get(name) ?? EVAL_REPLACEMENTS.get(name));

export const isProgramReplaced = (config: ModelConfig, modules: readonly PreparedModule[]) => {
  const declared = new Set(
    modules.flatMap((prepared) => prepared.module.constants.map((constant) => constant.name)),
  );
  const names = [
    ...config.constants.map((constant) => constant.name),
    ...config.substitutions
      .filter((item) => !isGeneratedReplacement(item.name, item.target))
      .map((item) => item.name),
  ].filter((name) => !declared.has(name));
  return names.some((name) =>
    modules.some(
      (prepared) => getDefinitionNameTable(prepared.module.definitions).getIndex(name) !== -1,
    ),
  );
};
