const sources = import.meta.glob<string>(
  ["../examples/*.{ts,tsx}", "../../../tla-ts/tests/fixtures/typescript/examples/two-phase/*.ts"],
  { query: "?raw", import: "default", eager: true },
);

const FILE_NAMES = [
  "likes.ts",
  "maze.ts",
  "search-box.tsx",
  "react-scheduler.ts",
  "react-lanes.ts",
  "solid-signals.ts",
  "effect-semaphore.ts",
  "typescript-queue.ts",
  "two-phase.ts",
];

export const PLAYGROUND_EXAMPLES = FILE_NAMES.map((fileName) => ({
  fileName,
  source:
    Object.entries(sources)
      .find((entry) => entry[0].endsWith(`/${fileName}`))?.[1]
      .trim() ?? "",
}));
