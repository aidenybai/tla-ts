import { execFile, execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { checkNpmFile } from "../scripts/npm-corpus";

const DIRECTORY = join(import.meta.dirname, "npm-packages");
const CLI = join(import.meta.dirname, "../../tla-ts/dist/cli.js");
const PROOF_CACHE = mkdtempSync(join(tmpdir(), "npm-proofs-"));

const proveNpmFile = (file: string) =>
  new Promise<string>((resolve) => {
    execFile(
      process.execPath,
      [CLI, "tlapm", "--cache-dir", PROOF_CACHE, file],
      { cwd: DIRECTORY },
      (_error, stdout, stderr) => resolve(`${stdout}${stderr}`),
    );
  });

const runInNode = (source: string) =>
  execFileSync(process.execPath, ["--input-type=module", "--eval", source], {
    cwd: DIRECTORY,
    encoding: "utf8",
  });

afterAll(() => rmSync(PROOF_CACHE, { recursive: true }));

describe.concurrent("npm packages", () => {
  it.each([
    ["ajv-async.ts", 4],
    ["ajv-cart.ts", 4],
    ["ajv-reading.ts", 24],
    ["ajv-schemas.ts", 4],
    ["ajv-stock.ts", 36],
    ["cron-parser-schedule.ts", 7],
    ["date-fns-fields.ts", 4],
    ["date-fns-match.ts", 2],
    ["date-fns-months.ts", 10],
    ["date-fns-now.ts", 4],
    ["date-fns-ranges.ts", 4],
    ["date-fns-shifts.ts", 4],
    ["date-fns-texts.ts", 4],
    ["decimal-methods.ts", 30],
    ["decimal-tenths.ts", 11],
    ["decimal-total.ts", 11],
    ["eventemitter3-emitter.ts", 14],
    ["eventemitter3-once.ts", 6],
    ["eventemitter3-totals.ts", 6],
    ["immer-account.ts", 36],
    ["immer-drafts.ts", 48],
    ["immer-patches.ts", 42],
    ["immer-stock.ts", 23],
    ["lodash-arrays.ts", 4],
    ["lodash-camel-case.ts", 5],
    ["lodash-clamp.ts", 11],
    ["lodash-entry.ts", 295],
    ["lodash-merge.ts", 16],
    ["lodash-objects.ts", 4],
    ["lodash-sets.ts", 126],
    ["lodash-texts.ts", 4],
    ["lodash-timers.ts", 12],
    ["lodash-totals.ts", 45],
    ["lru-cache-ages.ts", 41],
    ["lru-cache-fetches.ts", 26],
    ["lru-cache-order.ts", 31],
    ["lru-cache-scores.ts", 36],
    ["lru-cache-sizes.ts", 31],
    ["lru-cache-visits.ts", 245],
    ["luxon-hours.ts", 13],
    ["luxon-months.ts", 32],
    ["luxon-zones.ts", 9],
    ["minimatch-braces.ts", 3],
    ["minimatch-options.ts", 3],
    ["minimatch-paths.ts", 9],
    ["p-limit.ts", 30],
    ["p-queue-edges.ts", 29],
    ["p-queue-rates.ts", 46],
    ["p-queue-tasks.ts", 24],
    ["path-to-regexp-routes.ts", 12],
    ["qs-filters.ts", 10],
    ["qs-options.ts", 160],
    ["semver-exports.ts", 5],
    ["semver-order.ts", 121],
    ["semver-ranges.ts", 6],
    ["semver-release.ts", 31],
    ["semver-releases.ts", 27],
    ["superjson-map.ts", 13],
    ["superjson-values.ts", 14],
    ["uuid-ids.ts", 23],
    ["valibot-async.ts", 4],
    ["valibot-cart.ts", 53],
    ["valibot-changes.ts", 6],
    ["valibot-checks.ts", 6],
    ["valibot-limit.ts", 3],
    ["valibot-schemas.ts", 4],
    ["valibot-tools.ts", 2],
    ["xstate-exports.ts", 2],
    ["xstate-family.ts", 6],
    ["xstate-oven.ts", 60],
    ["xstate-player.ts", 47],
    ["xstate-shop.ts", 72],
    ["yaml-documents.ts", 4],
    ["yaml-edits.ts", 5],
    ["yaml-formats.ts", 4],
    ["yaml-nodes.ts", 5],
    ["yaml-recovery.ts", 4],
    ["yaml-stock.ts", 15],
    ["yaml-syntax.ts", 4],
    ["yaml-tags.ts", 3],
    ["yaml-tokens.ts", 5],
    ["yaml-values.ts", 5],
    ["yocto-queue-line.ts", 25],
    ["yocto-queue.ts", 40],
    ["zod-async.ts", 4],
    ["zod-cart.ts", 53],
    ["zod-formats.ts", 2],
    ["zod-parse.ts", 18],
    ["zod-tools.ts", 2],
    ["zod-values.ts", 6],
    ["zustand-apis.ts", 180],
    ["zustand-hydration.ts", 10],
    ["zustand-store.ts", 68],
    ["zustand-stores.ts", 15],
    ["zustand-volume.ts", 23],
  ])("checks every state of %s", async (file, states) => {
    const result = await checkNpmFile(DIRECTORY, file);
    expect(result.stdout).not.toContain("tla-ts calls no");
    expect(result.stdout).toContain("Model checking completed. No error has been found.");
    expect(result.stdout).toContain(` ${states} distinct states found, 0 states left on queue.`);
    expect(result.exit).toBe(0);
  });

  it.each([
    ["ajv-empty-cart.ts", ["order(0)"], "isSomethingOrdered"],
    ["date-fns-round-trip.ts", ["setDay(31)"], "doesSubtractingUndoAdding"],
    ["lodash-throttle-spacing.ts", ["saveThrice(30,150)"], "isEverySaveSpaced"],
    ["lodash-union-objects.ts", ["addUser(1)", "addUser(1)"], "isEveryUserUnique"],
    ["lru-cache-eviction.ts", ['save("blog")'], "isHomeKept"],
    ["path-to-regexp-slash.ts", ['visit("/users/ada/")'], "isPathCanonical"],
    ["semver-prerelease.ts", ['install("2.0.0-beta.1")'], "isEveryNewVersionAllowed"],
    ["yaml-binary-view.ts", ["view(1)"], "isViewKept"],
    ["yaml-chunks.ts", ["read(4)"], "isListKept"],
    ["yaml-root-text.ts", ['save(" a\\n")'], "isTextKept"],
    ["zod-async-abort.ts", ['signUp("a")'], "isShortNameNeverLookedUp"],
    ["zod-coerce-boolean.ts", ['readFlag("false")'], "isEnabledOnlyByTrue"],
    ["zustand-equality.ts", ["turn(1)"], "isShown"],
    ["zustand-nested-state.ts", ['setColor("red")'], "isSizeKept"],
  ])("finds the steps that break %s, as Node does", async (file, steps, invariant) => {
    const result = await checkNpmFile(DIRECTORY, file);
    expect(result.stdout).toContain(`Error: Invariant ${invariant} is violated.`);
    expect(
      [...result.stdout.matchAll(/^State \d+: <(.*\)) line /gm)].map((step) => step[1]),
    ).toEqual(steps);
    const replay = [
      `import * as model from "./${file}";`,
      `console.log(model.${invariant}());`,
      ...steps.map((step) => `await model.${step};`),
      `console.log(model.${invariant}());`,
    ].join("\n");
    expect(runInNode(replay)).toBe("true\nfalse\n");
  });

  it("rejects a check that freezes the state it reads, as Immer's applyPatches does", async () => {
    const result = await checkNpmFile(DIRECTORY, "immer-unfrozen-base.ts");
    expect(result.stdout).toContain(
      "tla-ts can't check isEmptyPatchHarmless as a function that changes nothing: its call changes the program's state",
    );
    expect(
      runInNode(
        'import { applyPatches, enablePatches } from "immer"; enablePatches(); const base = { items: [1] }; applyPatches(base, []); console.log(Object.isFrozen(base.items));',
      ),
    ).toBe("true\n");
  });

  it.each([
    ["ajv-async.ts", 49],
    ["ajv-reading.ts", 30],
    ["ajv-schemas.ts", 39],
    ["ajv-stock.ts", 139],
    ["cron-parser-quarters.ts", 22],
    ["cron-parser-schedule.ts", 79],
    ["date-fns-fields.ts", 59],
    ["date-fns-match.ts", 22],
    ["date-fns-months.ts", 44],
    ["date-fns-now.ts", 103],
    ["date-fns-ranges.ts", 103],
    ["date-fns-shifts.ts", 103],
    ["date-fns-texts.ts", 59],
    ["date-fns-units.ts", 49],
    ["decimal-methods.ts", 229],
    ["decimal-tenths.ts", 22],
    ["decimal-total.ts", 22],
    ["eventemitter3-emitter.ts", 305],
    ["eventemitter3-once.ts", 39],
    ["eventemitter3-totals.ts", 49],
    ["immer-account.ts", 191],
    ["immer-drafts.ts", 200],
    ["immer-stock.ts", 58],
    ["lodash-arrays.ts", 165],
    ["lodash-camel-case.ts", 30],
    ["lodash-clamp.ts", 39],
    ["lodash-objects.ts", 165],
    ["lodash-texts.ts", 165],
    ["lodash-timers.ts", 130],
    ["lodash-totals.ts", 220],
    ["lru-cache-ages.ts", 157],
    ["lru-cache-fetches.ts", 179],
    ["lru-cache-order.ts", 375],
    ["lru-cache-pages.ts", 44],
    ["lru-cache-scores.ts", 99],
    ["lru-cache-sizes.ts", 165],
    ["lru-cache-visits.ts", 44],
    ["luxon-hours.ts", 130],
    ["luxon-months.ts", 22],
    ["luxon-zones.ts", 76],
    ["minimatch-braces.ts", 30],
    ["minimatch-options.ts", 30],
    ["minimatch-paths.ts", 39],
    ["p-limit.ts", 95],
    ["p-queue-edges.ts", 30],
    ["p-queue-rates.ts", 79],
    ["p-queue-tasks.ts", 95],
    ["path-to-regexp-routes.ts", 49],
    ["qs-filters.ts", 22],
    ["qs-options.ts", 130],
    ["semver-exports.ts", 49],
    ["semver-order.ts", 356],
    ["semver-ranges.ts", 204],
    ["semver-release.ts", 814],
    ["semver-releases.ts", 22],
    ["superjson-map.ts", 22],
    ["superjson-url.ts", 22],
    ["superjson-values.ts", 39],
    ["uuid-ids.ts", 76],
    ["valibot-async.ts", 49],
    ["valibot-cart.ts", 130],
    ["valibot-changes.ts", 139],
    ["valibot-checks.ts", 164],
    ["valibot-limit.ts", 22],
    ["valibot-schemas.ts", 103],
    ["valibot-tools.ts", 72],
    ["valibot-url.ts", 22],
    ["xstate-exports.ts", 39],
    ["xstate-family.ts", 72],
    ["xstate-oven.ts", 79],
    ["xstate-player.ts", 157],
    ["xstate-shop.ts", 103],
    ["yaml-documents.ts", 30],
    ["yaml-edits.ts", 22],
    ["yaml-formats.ts", 22],
    ["yaml-nodes.ts", 30],
    ["yaml-recovery.ts", 30],
    ["yaml-stock.ts", 95],
    ["yaml-syntax.ts", 30],
    ["yaml-tags.ts", 22],
    ["yaml-tokens.ts", 30],
    ["yaml-values.ts", 22],
    ["yocto-queue-line.ts", 49],
    ["yocto-queue.ts", 130],
    ["zod-async.ts", 39],
    ["zod-cart.ts", 130],
    ["zod-formats.ts", 49],
    ["zod-order.ts", 30],
    ["zod-tools.ts", 60],
    ["zod-url.ts", 44],
    ["zod-values.ts", 60],
    ["zustand-apis.ts", 424],
    ["zustand-hydration.ts", 59],
    ["zustand-ledger.ts", 58],
    ["zustand-stores.ts", 59],
    ["zustand-volume.ts", 31],
  ])("proves every obligation of %s", async (file, obligations) => {
    expect(await proveNpmFile(file)).toContain(`[INFO]: All ${obligations} obligations proved.\n`);
  });

  it.each([
    ["date-fns-lost-months.ts", "addMonths(1)", "isEveryMonthKept()", "isEveryMonthKept'"],
    [
      "lodash-swapped-range.ts",
      "moveEnd(-5)",
      "isEveryMemberPositive(-3)",
      "(\\A value \\in Int : isEveryMemberPositive(value))'",
    ],
    [
      "lodash-throttle-spacing.ts",
      "saveThrice(30, 150)",
      "isEverySaveSpaced()",
      "isEverySaveSpaced'",
    ],
    ["path-to-regexp-slash.ts", 'visit("/users/ada/")', "isPathCanonical()", "isPathCanonical'"],
    ["lru-cache-eviction.ts", 'save("blog")', "isHomeKept()", "isHomeKept'"],
    ["qs-empty-list.ts", "removeTag()", "isListKept()", "isListKept'"],
    [
      "semver-prerelease.ts",
      'install("2.0.0-beta.1")',
      "isEveryNewVersionAllowed()",
      "isEveryNewVersionAllowed'",
    ],
    ["uuid-time-order.ts", "createNext()", "isSortedByTime()", "isSortedByTime'"],
    ["yaml-chunks.ts", "read(4)", "isListKept()", "isListKept'"],
    ["yaml-root-text.ts", 'save(" a\\n")', "isTextKept()", "isTextKept'"],
    [
      "zod-async-abort.ts",
      'signUp("a")',
      "isShortNameNeverLookedUp()",
      "isShortNameNeverLookedUp'",
    ],
    ["zustand-equality.ts", "turn(1)", "isShown()", "isShown'"],
  ])(
    "leaves the step that breaks %s unproved, as Node does",
    async (file, step, invariant, goal) => {
      const transcript = await proveNpmFile(file);
      expect(transcript).toContain("[ERROR]: 1/22 obligations failed.\n");
      expect(transcript).toContain(`PROVE  ${goal}\n`);
      expect(
        runInNode(
          `import * as model from "./${file}"; console.log(model.${invariant}); await model.${step}; console.log(model.${invariant});`,
        ),
      ).toBe("true\nfalse\n");
    },
  );

  it.each([
    ["ajv-laws-2019.ts", "4 obligations"],
    ["ajv-laws-2020.ts", "5 obligations"],
    ["ajv-laws-jtd.ts", "5 obligations"],
    ["ajv-laws-standalone.ts", "3 obligations"],
    ["ajv-laws-text.ts", "6 obligations"],
    ["date-fns-fp-laws-calendar.ts", "34 obligations"],
    ["date-fns-fp-laws-texts.ts", "20 obligations"],
    ["date-fns-fp-laws-times.ts", "12 obligations"],
    ["date-fns-fp-laws-units.ts", "14 obligations"],
    ["date-fns-fp-laws-weeks.ts", "31 obligations"],
    ["date-fns-fp-laws-years.ts", "14 obligations"],
    ["date-fns-fp-options-calendar.ts", "30 obligations"],
    ["date-fns-fp-options-texts.ts", "13 obligations"],
    ["date-fns-fp-options-times.ts", "11 obligations"],
    ["date-fns-fp-options-units.ts", "9 obligations"],
    ["date-fns-fp-options-weeks.ts", "30 obligations"],
    ["date-fns-fp-options-years.ts", "13 obligations"],
    ["date-fns-laws-calendar.ts", "34 obligations"],
    ["date-fns-laws-constants.ts", "6 obligations"],
    ["date-fns-laws-now.ts", "17 obligations"],
    ["date-fns-laws-texts.ts", "23 obligations"],
    ["date-fns-laws-times.ts", "12 obligations"],
    ["date-fns-laws-units.ts", "14 obligations"],
    ["date-fns-laws-weeks.ts", "31 obligations"],
    ["date-fns-laws-years.ts", "14 obligations"],
    ["date-fns-locale-laws-dates.ts", "12 obligations"],
    ["date-fns-locale-laws-distances.ts", "16 obligations"],
    ["date-fns-locale-laws-times.ts", "15 obligations"],
    ["date-fns-locale-laws-words.ts", "8 obligations"],
    ["decimal-laws.ts", "25 obligations"],
    ["decimal-laws-functions.ts", "6 obligations"],
    ["decimal-laws-pairs.ts", "17 obligations"],
    ["decimal-laws-text.ts", "13 obligations"],
    ["eventemitter3-laws.ts", "8 obligations"],
    ["immer-laws.ts", "11 obligations"],
    ["lodash-laws.ts", "3 obligations"],
    ["lru-cache-laws-limits.ts", "7 obligations"],
    ["lru-cache-laws-values.ts", "10 obligations"],
    ["minimatch-laws-options.ts", "19 obligations"],
    ["minimatch-laws-paths.ts", "11 obligations"],
    ["minimatch-laws-patterns.ts", "8 obligations"],
    ["minimatch-laws-raw.ts", "6 obligations"],
    ["semver-laws.ts", "1 obligation"],
    ["semver-laws-files.ts", "11 obligations"],
    ["semver-laws-overlaps.ts", "5 obligations"],
    ["semver-laws-ranges.ts", "6 obligations"],
    ["semver-laws-satisfies.ts", "6 obligations"],
    ["semver-laws-versions.ts", "17 obligations"],
    ["yocto-queue-laws.ts", "6 obligations"],
    ["zod-laws.ts", "2 obligations"],
  ])("checks and proves the laws of %s", async (file, obligations) => {
    const [checked, proved] = await Promise.all([
      checkNpmFile(DIRECTORY, file),
      proveNpmFile(file),
    ]);
    expect(checked.stdout).toContain("Model checking completed. No error has been found.");
    expect(checked.exit).toBe(0);
    expect(proved).toContain(`[INFO]: All ${obligations} proved.\n`);
  });

  it.each([
    ["ajv-laws-byte.ts", "forallAt6", "1/1 obligation"],
    ["date-fns-fp-laws-swapped.ts", "forallAt6", "1/1 obligation"],
    ["date-fns-laws-months.ts", "forallAt6", "1/1 obligation"],
    ["date-fns-locale-laws-basque.ts", "forallAt8", "1/1 obligation"],
    ["decimal-laws-rounded.ts", "forallAt4", "1/1 obligation"],
    ["eventemitter3-laws-twice.ts", "forallAt4", "1/1 obligation"],
    ["immer-laws-zero.ts", "forallAt4", "1/1 obligation"],
    ["lodash-laws-reversed.ts", "forallAt13", "1/3 obligations"],
    ["lru-cache-laws-expired.ts", "forallAt4", "1/1 obligation"],
    ["minimatch-laws-hidden.ts", "forallAt5", "1/1 obligation"],
    ["semver-laws-prerelease.ts", "forallAt7", "1/1 obligation"],
    ["semver-laws-subset.ts", "forallAt4", "1/1 obligation"],
    ["zod-laws-exclusive.ts", "forallAt11", "1/2 obligations"],
  ])("neither checks nor proves the wrong law of %s", async (file, law, obligations) => {
    const [checked, proved] = await Promise.all([
      checkNpmFile(DIRECTORY, file),
      proveNpmFile(file),
    ]);
    expect(checked.stdout).toContain(`Error: Invariant ${law} is violated`);
    expect(checked.exit).toBe(12);
    expect(proved).toContain(`[ERROR]: ${obligations} failed.\n`);
  });
});
