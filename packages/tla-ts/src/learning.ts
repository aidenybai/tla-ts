import type { CheckOptions } from "./check";
import {
  carryConfigEdits,
  type CompiledSpec,
  getAcceptedCompiledSpec,
  isProgramReplaced,
} from "./compile";
import { TlaEvalSourceError, TlaUnsupportedError } from "./errors";
import { type CliSettings, getModelConfig } from "./search";
import type { Value } from "./values";

type RunOptions = CheckOptions & CliSettings;

const replaceProgram = (
  options: RunOptions,
  generatedConfig: string,
  recompiled: CompiledSpec,
): RunOptions | undefined => {
  const version = options.version;
  const config =
    options.config === generatedConfig
      ? recompiled.config
      : carryConfigEdits(
          getModelConfig(options),
          getModelConfig({ config: generatedConfig, version }),
          getModelConfig({ config: recompiled.config, version }),
        );
  return config === undefined ? undefined : { ...options, ...recompiled, config };
};

/** The options of a check against a trace, whose program compile() compiled for a check without one. */
export const compileTraced = (options: RunOptions): RunOptions => {
  if (options.preparedModules === undefined) return options;
  const accepted = getAcceptedCompiledSpec(options.preparedModules);
  if (accepted !== undefined && accepted.compileTraced === undefined) return options;
  const traced =
    accepted?.compileTraced === undefined ||
    accepted.source !== options.source ||
    accepted.loadModule !== options.loadModule
      ? undefined
      : replaceProgram(options, accepted.config, accepted.compileTraced());
  return traced ?? { ...options, isImportHidden: true };
};

export const createLearner = async (givenOptions: RunOptions, learnedGoals: Set<string>) => {
  const isReplaced =
    givenOptions.preparedModules !== undefined &&
    isProgramReplaced(givenOptions.preparedModules, givenOptions.config, givenOptions.version);
  const options: RunOptions = isReplaced
    ? {
        ...givenOptions,
        natives: undefined,
        successorWorkers: undefined,
        getWorkerProgram: undefined,
      }
    : givenOptions;
  const learnKeys = options.learnKeys;
  if (learnKeys === undefined) return { options, learning: undefined };
  const stops = await import("./typescript/spec/stop");
  const accepted = options.preparedModules && getAcceptedCompiledSpec(options.preparedModules);
  let isSourceEdited = accepted !== undefined && accepted.source !== options.source;
  const isConfigEdited = accepted !== undefined && accepted.config !== options.config;
  const isSanyAccepted =
    options.isSanyAccepted ??
    (accepted !== undefined &&
      !isSourceEdited &&
      !isConfigEdited &&
      (options.moduleOperators === undefined || options.moduleOperators.length === 0));
  const loadCompiledModule = accepted?.loadModule;
  const getNewGoal = (message: string) => {
    const goal = stops.getStopGoal(message);
    const isLearnable =
      goal === "environment" ||
      (options.natives !== undefined &&
        (goal === "names" || !isSourceEdited) &&
        (goal !== "waiting" ||
          (options.waitingCalls !== undefined &&
            stops.isWaitingLearnable(message, options.waitingCalls))));
    return goal === undefined || !isLearnable || learnedGoals.has(goal) ? undefined : goal;
  };
  return {
    options: {
      ...options,
      isSanyAccepted,
      shouldLearnStop: (message: string) => getNewGoal(message) !== undefined,
      loadModule:
        loadCompiledModule === undefined || loadCompiledModule === options.loadModule
          ? options.loadModule
          : (name: string) => {
              const text = options.loadModule?.(name);
              if (text !== loadCompiledModule(name)) isSourceEdited = true;
              return text;
            },
    },
    learning: {
      nameNeededRelease: stops.nameNeededRelease,
      learnStop: (message: string) => {
        const goal = getNewGoal(message);
        if (goal === undefined) return undefined;
        learnedGoals.add(goal);
        return stops.getGoalKey(goal);
      },
      recompile: async (keys: readonly (Value | undefined)[]): Promise<RunOptions> => {
        if (isSourceEdited) {
          throw new TlaUnsupportedError(
            "This check had to compile the program again to run an eval string or use a host answer. tla-ts can't carry your changes to the compiled source or its modules over to the new one. Make your changes in the program's files or in the config instead, then compile again.",
          );
        }
        const learned = await learnKeys(keys);
        if (!isConfigEdited) return { ...options, ...learned };
        const learnedConfig = getModelConfig({ ...learned, version: options.version });
        return {
          ...options,
          ...learned,
          config: {
            ...getModelConfig(options),
            constants: learnedConfig.constants,
            substitutions: learnedConfig.substitutions,
            rawConstants: learnedConfig.rawConstants,
          },
        };
      },
      recompileForStop: (message: string): RunOptions | undefined => {
        const recompiled =
          isSourceEdited || isReplaced ? undefined : accepted?.recompile?.(message);
        return accepted === undefined || recompiled === undefined
          ? undefined
          : replaceProgram(options, accepted.config, recompiled);
      },
    },
  };
};

export const runLearning = async <Result>(
  options: RunOptions,
  run: (attemptOptions: RunOptions) => Result,
): Promise<Result> => {
  const learnedGoals = new Set<string>();
  let attemptOptions = options;
  while (true) {
    const learner = await createLearner(attemptOptions, learnedGoals);
    try {
      return run(learner.options);
    } catch (error) {
      if (!(error instanceof TlaEvalSourceError) || learner.learning === undefined) throw error;
      const key = learner.learning.learnStop(error.message);
      attemptOptions = await learner.learning.recompile([
        key === undefined ? error.key : await key,
      ]);
    }
  }
};
