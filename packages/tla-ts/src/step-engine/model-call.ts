import { TlaStepEngineFallback } from "../errors";
import type { Value } from "../values";
import { registers, STATE } from "./engine";
import { getList } from "./heap";
import {
  ABRUPT,
  getFragment,
  runFragment,
  toNative,
  type NativePorts,
  type Slot,
} from "./native-code";
import { fromTla, isEmptyModel, toList, unitsToString, type NativeValue } from "./native-values";

export const EXPORTS_PREFIX = "module.exports.";

export interface ModelCallSite {
  name: string;
  helper: Value;
  context: NativeValue;
}

const getPort = (natives: NativePorts, name: string) => {
  const port = natives.ports.get(name);
  if (port === undefined) throw new TlaStepEngineFallback(`a model call without ${name}`);
  return port;
};

const readBinding = (natives: NativePorts, context: NativeValue, bound: string) => {
  const reference = getPort(natives, "ResolveBinding").run(STATE, context, bound, true);
  return reference === ABRUPT ? ABRUPT : getPort(natives, "GetValue").run(STATE, reference);
};

export const callFunction = (
  natives: NativePorts,
  site: ModelCallSite,
  func: Slot,
  args: NativeValue,
): Slot => {
  const settle = getFragment(natives, "SettleJobs@ProgramCode");
  if (settle === null) throw new TlaStepEngineFallback("a model call without SettleJobs");
  const call = getPort(natives, "Call");
  const isPlainCall = getList(site.helper).length === 0;
  const target =
    func === ABRUPT || isPlainCall
      ? func
      : readBinding(natives, site.context, unitsToString(site.helper));
  const result =
    target === ABRUPT
      ? ABRUPT
      : call.run(
          STATE,
          target,
          fromTla(registers.constants.undefinedValue),
          isPlainCall ? args : [toNative(func), ...toList(args)],
        );
  const settled = result === ABRUPT ? ABRUPT : runFragment(settle, []);
  if (!isEmptyModel(registers.nativeHeap.getField("exitCode"))) {
    throw new TlaStepEngineFallback("a checked call that exits");
  }
  return settled === ABRUPT ? ABRUPT : result;
};

export const callModel = (natives: NativePorts, site: ModelCallSite, args: NativeValue) => {
  if (site.name.startsWith(EXPORTS_PREFIX)) {
    throw new TlaStepEngineFallback("a call of module.exports on a held heap");
  }
  return callFunction(natives, site, readBinding(natives, site.context, site.name), args);
};
