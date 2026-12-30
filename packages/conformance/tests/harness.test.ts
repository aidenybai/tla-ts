import { afterAll, beforeAll, describe, expect, it } from "vite-plus/test";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { gunzipSync, gzipSync } from "node:zlib";
import { getDiff } from "../scripts/diff";
import {
  createWorkers,
  createProgress,
  getHost,
  HOSTS,
  MissingHostFileError,
  runTest,
  UnknownHostError,
} from "../scripts/hosts";
import {
  GENERATED_DIRECTORY,
  getContexts,
  getCorrection,
  getOutcomeForExit,
  getRecording,
  getShard,
  isSameFiles,
  keepCorrection,
  OUTCOME_EXITS,
  parseTest,
  renderTest,
  SUITE_DIRECTORY,
  writeRecordings,
} from "../scripts/test-file";
import { getMessageCodes, normalizeFile, normalizeTranscript } from "../scripts/transcript";
import { getValueFileText } from "../scripts/value-file";

const SOURCE = `(*---
description: A test.
outcome: success
flags: [expression]
---*)
---- MODULE sample ----
Test == TRUE
====
`;

const RECORDED = `${SOURCE}
(*--- recorded
all:
  exit: 0
---*)
`;

const parseSample = (text: string) => {
  const test = parseTest(join(SUITE_DIRECTORY, "tlc/sample.tla"), text);
  if (!test) throw new Error("expected a test");
  return test;
};

const readTest = (path: string) => {
  const test = parseTest(path, readFileSync(path, "utf8"));
  if (!test) throw new Error("expected a test");
  return test;
};

describe("parseTest", () => {
  it("treats a file without a header as a fixture", () => {
    expect(
      parseTest(join(SUITE_DIRECTORY, "tlc/Fixture.tla"), "---- MODULE Fixture ----\n====\n"),
    ).toBeUndefined();
  });

  it("gives a recorded test the same source as an unrecorded one", () => {
    expect(parseSample(RECORDED).source).toBe(parseSample(SOURCE).source);
    expect(getRecording(parseSample(RECORDED), "next")).toEqual({ exit: 0 });
  });
});

describe("getShard", () => {
  it("spreads the long range checks across shards before the short cases", () => {
    const paths = [
      "000/random_00001.tla",
      "004/random_02309.tla",
      "004/random_02310.tla",
      "008/random_04193.tla",
      "008/random_04194.tla",
      "013/random_06973.tla",
      "015/random_07533.tla",
      "016/random_08023.tla",
    ];
    const tests = paths.map((file) => readTest(join(GENERATED_DIRECTORY, "random", file)));
    expect(getShard(tests, "0/2").map((test) => test.moduleName)).toEqual([
      "random_02309",
      "random_06973",
      "random_08023",
      "random_02310",
    ]);
    expect(getShard(tests, "1/2").map((test) => test.moduleName)).toEqual([
      "random_04193",
      "random_07533",
      "random_00001",
      "random_04194",
    ]);
    expect(getShard(tests, undefined).map((test) => test.fileName)).toEqual(
      paths.map((file) => basename(file)),
    );
  });
});

describe("getCorrection", () => {
  const corrected = parseSample(
    RECORDED.replace("outcome: success\n", "outcome: success\ncorrect:\n  all:\n    exit: 10\n"),
  );

  it("gives a test's correct outcome next to the recording of its oracle", () => {
    expect([getCorrection(corrected, "next"), getRecording(corrected, "next")]).toEqual([
      { exit: 10 },
      { exit: 0 },
    ]);
  });

  it("keeps the correct outcome while the module stays the same", () => {
    const metadata = { description: "A test.", outcome: "success" };
    const module = "---- MODULE sample ----\nTest == TRUE\n====\n";
    expect(keepCorrection(corrected, metadata, module).correct).toEqual({ all: { exit: 10 } });
    expect(keepCorrection(corrected, metadata, module.replace("TRUE", "FALSE")).correct).toBe(
      undefined,
    );
  });
});

describe("getOutcomeForExit", () => {
  it.each([
    [0, "success"],
    [1, "usage-error"],
    [10, "assumption-violation"],
    [12, "safety-violation"],
    [150, "parse-error"],
    [151, "config-error"],
    [2, undefined],
  ])("names the outcome of exit code %i", (exit, outcome) => {
    expect(getOutcomeForExit(OUTCOME_EXITS, exit)).toBe(outcome);
  });
});

describe("CONFORMANCE_WORKERS", () => {
  it.each(["0", "-1", "abc", "1.5"])("rejects %s instead of checking nothing", (count) => {
    const run = spawnSync("bun", ["scripts/run.ts", "conformance", "no such test"], {
      cwd: join(import.meta.dirname, ".."),
      encoding: "utf8",
      env: { ...process.env, CONFORMANCE_WORKERS: count },
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("CONFORMANCE_WORKERS must be a positive integer.");
  });
});

describe("getContexts", () => {
  it("appends each context inside the module and keeps the test's line numbers", () => {
    const contexts = getContexts(parseSample(SOURCE));
    expect(contexts.map((context) => context.name)).toEqual([
      "assume",
      "init",
      "next",
      "invariant",
      "property",
    ]);
    for (const context of contexts) {
      expect(context.source.split("\n")[6]).toBe("Test == TRUE");
      expect(context.source.trimEnd().endsWith("====")).toBe(true);
    }
  });

  it("keeps only the contexts a test names", () => {
    const test = parseSample(SOURCE.replace("flags:", "contexts: [next]\nflags:"));
    expect(getContexts(test).map((context) => context.name)).toEqual(["next"]);
  });
});

describe("normalizeTranscript", () => {
  const options = { directory: "/tmp/run", isStateSpaceRelevant: true };

  it("drops what differs between runs and keeps what a host must match", () => {
    const output = [
      "@!@!@STARTMSG 2262:0 @!@!@",
      "TLC2 Version 2026.11.03",
      "@!@!@ENDMSG 2262 @!@!@",
      "Parsing file /tmp/run/sample.tla",
      "printed",
      "@!@!@STARTMSG 2190:0 @!@!@",
      "Finished computing initial states: 1 distinct state generated at 2026-11-05 14:16:46.",
      "@!@!@ENDMSG 2190 @!@!@",
      "@!@!@STARTMSG 2116:1 @!@!@",
      "Temporal property neg_prop_146115 was violated in /tmp/run/sample.tla.",
      "@!@!@ENDMSG 2116 @!@!@",
    ].join("\n");
    expect(normalizeTranscript(output, options)).toBe(
      [
        "| printed",
        "2190:0 Finished computing initial states: 1 distinct state generated at <date>.",
        "2116:1 Temporal property neg_prop_<id> was violated in sample.tla.",
      ].join("\n"),
    );
  });

  it("drops the clock from the names of the constraints that TLC generates for _POSSIBLE", () => {
    expect(
      normalizeTranscript(
        "@!@!@STARTMSG 2778:0 @!@!@\n<_PossibleAC_At_1_1798340476876 line 4, col 1 to line 4, col 31 of module _PossibleModule_17983404768762>: 4:4\n@!@!@ENDMSG 2778 @!@!@",
        options,
      ),
    ).toBe(
      "2778:0 <_PossibleAC_At_1_<id> line 4, col 1 to line 4, col 31 of module _PossibleModule_<id>>: 4:4",
    );
  });

  it("leaves out the state counts of a harness wrapper", () => {
    const output = "@!@!@STARTMSG 2199:0 @!@!@\n1 states generated\n@!@!@ENDMSG 2199 @!@!@";
    expect(normalizeTranscript(output, { ...options, isStateSpaceRelevant: false })).toBe("");
  });
});

describe("normalizeFile", () => {
  it("drops the run directory and the date a trace spec was generated on", () => {
    expect(
      normalizeFile(
        'IODeserialize("/tmp/run/te_out.bin", TRUE)\n\\* Generated on Sat Nov 21 17:09:57 PST 2026\n',
        "/tmp/run",
      ),
    ).toBe('IODeserialize("te_out.bin", TRUE)\n\\* Generated on <date>\n');
  });
});

describe("getValueFileText", () => {
  const tlcTrace = readFileSync(
    join(import.meta.dirname, "../../tla-ts/tests/fixtures/load-trace/MCDieHarder.bin"),
  );

  it("reads each value with the variable location of every string it holds", () => {
    const lines = getValueFileText(tlcTrace).split("\n");
    expect(lines[0]).toBe("values: 1");
    expect(lines[1]).toContain(
      '<<6, [contents |-> ("j1" :> 2 @@ "j2" :> 5)]>>, [name |-> "JugToJug", location |-> [beginLine |-> 62, beginColumn |-> 7, endLine |-> 63, endColumn |-> 59, module |-> "DieHarder"], context |-> [j |-> "j2", k |-> "j1"], parameters |-> <<"j", "k">>], <<7, [contents |-> ("j1" :> 3 @@ "j2" :> 4)]>>',
    );
    expect(lines.slice(2, 5)).toEqual(["strings:", '"vars" loc -1', '"contents" loc 0']);
  });

  it("counts every value the file holds", () => {
    const data = gunzipSync(tlcTrace);
    const lines = getValueFileText(gzipSync(Buffer.concat([data, data]))).split("\n");
    expect([lines[0], lines[2]]).toEqual(["values: 2", lines[1]]);
  });

  it("reports a file cut short", () => {
    expect(getValueFileText(gzipSync(gunzipSync(tlcTrace).subarray(0, 100)))).toMatch(
      /^undecodable: /,
    );
  });
});

describe("isSameFiles", () => {
  it("tells recordings apart by the text of any file, or by whether it was written", () => {
    const recording = { exit: 0, files: { "states.dot": "digraph", "te_out.bin": null } };
    const isSameAs = (files: Record<string, string | null>) =>
      isSameFiles(recording, { exit: 0, files });
    expect([
      isSameAs({ "te_out.bin": null, "states.dot": "digraph" }),
      isSameAs({ "states.dot": "digraph", "te_out.bin": "values: 1" }),
      isSameAs({ "states.dot": "digraph" }),
      isSameAs({}),
    ]).toEqual([true, false, false, false]);
    expect(isSameFiles({ exit: 0 }, { exit: 0, files: {} })).toBe(true);
  });
});

describe("writeRecordings and renderTest", () => {
  const directory = mkdtempSync(join(tmpdir(), "conformance-harness-"));
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  it("keep the blank lines that end a recording's last file", () => {
    const path = join(directory, "sample.tla");
    const test = parseTest(path, SOURCE);
    if (!test) throw new Error("expected a test");
    const files = { "states.dump": "State 1:\nx = 0\n\n" };
    writeRecordings(test, { model: { exit: 0, files } });
    expect(parseTest(path, readFileSync(path, "utf8"))?.recordings).toEqual({
      all: { exit: 0, files },
    });
  });

  it("keep the blank lines that end a header's last field", () => {
    const metadata = { description: "A test.", outcome: "success", config: "INIT Init\n\n" };
    const module = "---- MODULE sample ----\n====\n";
    expect(parseSample(renderTest(metadata, module)).metadata).toEqual(metadata);
  });
});

describe("runTest on a module that lists files", () => {
  const test = parseSample(
    "(*---\ndescription: A test.\noutcome: success\nfiles: [out.txt, missing.txt]\n---*)\n---- MODULE sample ----\n====\n",
  );

  it("records each file the run writes, and null for one it doesn't", async () => {
    const script = 'require("fs").writeFileSync("out.txt", process.cwd() + "/sample.tla")';
    const result = await runTest({ tlc: ["node", "-e", script, "--"] }, test, getContexts(test)[0]);
    expect(result.files).toEqual({ "out.txt": "sample.tla", "missing.txt": null });
  });
});

describe("runTest with shared workers", () => {
  const scripts = join(import.meta.dirname, "../.scripts");
  mkdirSync(scripts, { recursive: true });
  const directory = mkdtempSync(join(scripts, "workers-"));
  beforeAll(() => {
    execFileSync("bun", [
      "build",
      join(import.meta.dirname, "../scripts/cli-worker.ts"),
      "--target=node",
      "--packages=external",
      "--outdir",
      directory,
    ]);
  });
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  const checkRecordings = async (paths: string[]) => {
    const host = HOSTS.get("tla-ts");
    if (!host) throw new UnknownHostError("tla-ts");
    const workers = createWorkers(directory);
    try {
      for (const path of paths) {
        const test = readTest(path);
        for (const context of getContexts(test)) {
          expect(await runTest(host, test, context, { workers })).toEqual({
            transcript: "",
            ...getRecording(test, context.name),
          });
        }
      }
    } finally {
      await workers.close();
    }
  };

  it("keeps each exit and transcript separate across errors and successes", async () => {
    await checkRecordings(
      [
        "arithmetic/div/div_int_maximum__bag.tla",
        "equality/model_value/equals_model_value__model_value.tla",
        "precedence/approx/prec_approx__approx.tla",
        "random/000/random_00006.tla",
        "levels/level_always__action.tla",
        "state_space/case/branch/space_case__branch__action_constraint.tla",
        "liveness/branch_and_sink/strong/live_branch_and_sink__strong__always_eventually_action.tla",
        "config_values/assignment/definition/cfg_assignment__definition__add.tla",
      ].map((file) => join(GENERATED_DIRECTORY, file)),
    );
  });

  it("keeps stdin closed and separates proof diagnostics from model output and files", async () => {
    await checkRecordings([
      join(SUITE_DIRECTORY, "tlc/standard/tlc_get_set/pause_true_prompts.tla"),
      join(SUITE_DIRECTORY, "tlapm/smoke/parse_error.tla"),
      join(SUITE_DIRECTORY, "tlc/checker/simulate/file_and_num.tla"),
      join(SUITE_DIRECTORY, "tlapm/smoke/arith_by_smt.tla"),
      join(SUITE_DIRECTORY, "tlc/temporal/modes/dfid_fairness_only_accepted.tla"),
      join(SUITE_DIRECTORY, "tlc/standard/tlc_ext/assert_error_head.tla"),
    ]);
  });

  it("keeps the output of a generated expression separate from all five contexts", async () => {
    const comparisons = join(SUITE_DIRECTORY, "tlc/expressions/arithmetic/compare");
    await checkRecordings([
      join(comparisons, "geq_integers_message_names_geq.tla"),
      join(comparisons, "limits_compare.tla"),
      join(GENERATED_DIRECTORY, "equality/model_value/equals_model_value__false.tla"),
    ]);
  });
});

describe("getDiff", () => {
  const init = "2773:0 <Init line 3, col 1 to line 3, col 4 of module Clock>: 1:1";
  const next = "2772:0 <Next line 4, col 1 to line 4, col 4 of module Clock>: 2:3";
  const guard = "2221:0   line 4, col 9 to line 4, col 13 of module Clock: 3";
  const range = "2775:0   |line 4, col 24 to line 4, col 27 of module Clock: 3:9";
  const report = [init, next, guard, range];
  const getChangedLines = (lines: string[]) =>
    getDiff({ exit: 0, transcript: report.join("\n") }, { exit: 0, transcript: lines.join("\n") })
      .split("\n")
      .slice(2)
      .filter((line) => /^[+-]/.test(line));

  it("returns nothing for two equal reports", () => {
    expect(getChangedLines(report)).toEqual([]);
  });

  it("returns a line whose count, cost or nesting differs with both of its texts", () => {
    for (const [line, changed] of [
      [next, next.replace("2:3", "1:3")],
      [guard, guard.replace(": 3", ": 4")],
      [range, range.replace("3:9", "3:18")],
      [range, range.replace("|", "||")],
    ]) {
      expect(getChangedLines(report.map((other) => (other === line ? changed : other)))).toEqual([
        `-${line}`,
        `+${changed}`,
      ]);
    }
  });

  it("returns a line that only one report has", () => {
    expect(getChangedLines([init, next, range])).toEqual([`-${guard}`]);
    expect(getChangedLines([init, next, guard, guard, range])).toEqual([`+${guard}`]);
  });

  it("returns a line that moved once where it was and once where it is", () => {
    expect(getChangedLines([next, guard, range, init])).toEqual([`-${init}`, `+${init}`]);
  });

  it("returns the exits when only they differ", () => {
    expect(getDiff({ exit: 0, transcript: init }, { exit: 12, transcript: init })).toContain(
      "-exit 0\n+exit 12\n",
    );
  });
});

describe("getMessageCodes", () => {
  it("ignores printed lines and message text", () => {
    expect(getMessageCodes("| 2190:0 printed\n2190:0 a\nb\n2199:0 c")).toBe("2190 2199");
  });
});

describe("getHost", () => {
  it("tells a proof from a model by its suite", () => {
    expect(parseSample(SOURCE).kind).toBe("tlc");
    expect(parseTest(join(SUITE_DIRECTORY, "tlapm/proofs/sample.tla"), SOURCE)?.kind).toBe("tlapm");
  });

  it("splits a custom host command into its arguments for every suite", () => {
    const command = ["node", "--stack-size=8000", "cli.js"];
    expect(getHost("node --stack-size=8000 cli.js")).toEqual({
      tlc: command,
      tlapm: command,
    });
  });

  const directory = mkdtempSync(join(tmpdir(), "conformance-host-"));
  afterAll(() => rmSync(directory, { recursive: true, force: true }));

  it("keeps a quoted path with a space as one argument", () => {
    const cli = join(directory, "my tools/cli.js");
    mkdirSync(dirname(cli));
    writeFileSync(cli, "");
    expect(getHost(`node "${cli}" --library='/a b'  -deadlock`).tlc).toEqual([
      "node",
      cli,
      "--library=/a b",
      "-deadlock",
    ]);
  });

  it("names a host's missing CLI before it runs any test", () => {
    const cli = join(directory, "missing/dist/cli.js");
    expect(() => getHost(`node --stack-size=8000 ${cli}`)).toThrow(
      new MissingHostFileError(cli, undefined),
    );
    expect(() => getHost(`node --stack-size=8000 ${cli}`)).toThrow(MissingHostFileError);
  });

  it("rejects a host that names neither a host nor a program", () => {
    expect(() => getHost("constructor")).toThrow(new UnknownHostError("constructor"));
    expect(() => getHost("constructor")).toThrow(UnknownHostError);
  });
});

it("reports the exit status of a host that throws", async () => {
  const test = parseSample(SOURCE);
  const script = "throw new Error('no verdict')";
  const result = await runTest({ tlc: ["node", "-e", script, "--"] }, test, getContexts(test)[0]);
  expect(result.exit).toBe(1);
});

describe("createProgress", () => {
  it("reports once each time the run count passes the interval", () => {
    const isProgressDue = createProgress(500);
    expect(
      [499, 500, 501, 504, 505, 998, 1003, 1004, 2600, 2601].map((count) => isProgressDue(count)),
    ).toEqual([false, true, false, false, false, false, true, false, true, false]);
  });
});
