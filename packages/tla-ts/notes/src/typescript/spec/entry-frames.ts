import type { ProgramSystem } from "../system";
import { type EntryFrameRecord, getRecordedEntryFrames } from "./node-library";
import { isReferenceNode } from "./realm";
import { getCallPosition, getNodeSources, hasConfigFile, hasPreloads } from "./resolve";

const MODULE_JOB = "internal/modules/esm/module_job";
const MODULE_LOADER = "internal/modules/esm/loader";
const RUN_MAIN = "internal/modules/run_main";

type EntryFrame = readonly [text: string, id: string, beforeCall: RegExp];

const EVALUATE_SYNC: EntryFrame = [
  "#evaluateSync (*)",
  MODULE_JOB,
  /return this\.module\.(?=evaluateSync\(\);)/g,
];
const RUN_ASYNC: EntryFrame = [
  "ModuleJobSync.run (*)",
  MODULE_JOB,
  /this\.evaluationPromise = this\.module\.(?=evaluate\()/g,
];
const RUN_TICKS: EntryFrame = [
  "process.processTicksAndRejections (*)",
  "internal/process/task_queues",
  /^function processTicksAndRejections\(\) \{[^]*? (?=runMicrotasks\(\);)/gm,
];
const RUN_ENTRY: EntryFrame = [
  "async asyncRunEntryPointWithESMLoader (*)",
  RUN_MAIN,
  /^ *(?=await callback\(cascadedLoader\);)/gm,
];

interface EntryRun {
  isTyped: boolean;
  isWarned: boolean;
  isAsync: boolean;
}

const getEntryLayout = (run: EntryRun): readonly EntryFrame[] => {
  // Node runs promise jobs from its queue of ticks where it queued a warning.
  const ticks = run.isWarned ? [RUN_TICKS] : [];
  if (Number(process.versions.node.split(".")[1]) < 14) {
    return [
      ["ModuleJob.run (*)", MODULE_JOB, /^ *await this\.module\.(?=evaluate\()/gm],
      ...ticks,
      ["async *", MODULE_LOADER, /const \{ module \} = (?=await moduleJob\.run\()/g],
      RUN_ENTRY,
    ];
  }
  if (!run.isTyped) {
    return [
      ...(run.isAsync
        ? [RUN_ASYNC]
        : [
            EVALUATE_SYNC,
            [
              "ModuleJobSync.run (*)",
              MODULE_JOB,
              /^ *this\.#evaluateSync(?=\(\);)/gm,
            ] satisfies EntryFrame,
          ]),
      ["*", MODULE_LOADER, /await moduleJob\.(?=run\()/g],
      ...ticks,
    ];
  }
  if (run.isAsync) {
    return [RUN_ASYNC, ["*", RUN_MAIN, /await job\.(?=run\(true\);)/g], ...ticks, RUN_ENTRY];
  }
  return [
    EVALUATE_SYNC,
    ["ModuleJobSync.runSync (*)", MODULE_JOB, /const namespace = this\.#evaluateSync(?=\(\);)/g],
    ["*", MODULE_LOADER, /^ *job\.(?=runSync\(\);)/gm],
    [
      "TracingChannel.traceSync (*)",
      "diagnostics_channel",
      /^ {2}traceSync\([^]*? return (?=ReflectApply\()/gm,
    ],
    ["ModuleLoader.importForEntryPoint (*)", MODULE_LOADER, /return onImport\.(?=traceSync\()/g],
    [
      "Module.executeUserEntryPoint [as runMain] (*)",
      RUN_MAIN,
      /const job = cascadedLoader\.(?=importForEntryPoint\()/g,
    ],
    [
      "*",
      "internal/main/run_main_module",
      /^require\('internal\/modules\/cjs\/loader'\)\.Module\.(?=runMain\()/gm,
    ],
  ];
};

const readEntryFrames = (run: EntryRun): string[] | undefined => {
  if (!isReferenceNode()) return undefined;
  const layout = getEntryLayout(run);
  const sources = getNodeSources();
  const frames = layout.flatMap((frame) => {
    const position = getCallPosition(String(Reflect.get(sources, frame[1])), frame[2]);
    return position === undefined
      ? []
      : [frame[0].replace("*", () => `node:${frame[1]}:${position.line}:${position.column}`)];
  });
  return frames.length === layout.length ? frames : undefined;
};

const ENTRY_RUNS: readonly EntryRun[] = [false, true].flatMap((isTyped) =>
  [false, true].flatMap((isWarned) =>
    [false, true].map((isAsync) => ({ isTyped, isWarned, isAsync })),
  ),
);

// Bun has none of the files that these frames are in, so the build records them on Node.
export const recordEntryFrames = (): EntryFrameRecord =>
  ENTRY_RUNS.map((run) => readEntryFrames(run) ?? null);

export const getEntryFrames = (
  run: EntryRun,
  system: ProgramSystem,
): readonly string[] | undefined => {
  if (hasConfigFile() || hasPreloads()) return undefined;
  const recorded = getRecordedEntryFrames(system);
  if (recorded === undefined) return readEntryFrames(run);
  const index = ENTRY_RUNS.findIndex(
    (entry) =>
      entry.isTyped === run.isTyped &&
      entry.isWarned === run.isWarned &&
      entry.isAsync === run.isAsync,
  );
  return recorded[index] ?? undefined;
};
