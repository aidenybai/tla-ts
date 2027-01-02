import { createHash } from "node:crypto";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vite-plus/test";
import { check, type CheckOptions } from "../../src";
import { TlaDumpLimitError } from "../../src/errors";
import { checkFixture, FIXTURES, getModuleLoader } from "./check-harness";
import { createCliHarness } from "./cli-harness";

const cli = createCliHarness();

const readTlcDump = (name: string) => readFileSync(join(FIXTURES, "state-graph", name), "utf8");

const dumpFixture = async (
  directory: string,
  name: string,
  dump: NonNullable<CheckOptions["dump"]>,
  options: Partial<CheckOptions> = {},
) => {
  const written = new Map<string, string>();
  const result = await checkFixture(directory, name, name, {
    loadModule: getModuleLoader(directory),
    onPrint: () => {},
    writeFile: (path, content) => written.set(path, String(content)),
    dump,
    ...options,
  });
  return { result, written };
};

describe("check dumps the state graph like TLC's -dump", () => {
  it("writes a deadlocked counter like -dump dot,actionlabels", async () => {
    const dump = await dumpFixture("counter", "Counter", {
      path: "Counter.dot",
      dot: true,
      actionLabels: true,
    });
    expect(dump.result.status).toBe("deadlock");
    expect(dump.written.get("Counter.dot")).toBe(readTlcDump("Counter.dot"));
  });

  it("writes a dump within its most characters as TLC does", async () => {
    const tlcDump = readTlcDump("Counter.dot");
    const dump = await dumpFixture("counter", "Counter", {
      path: "Counter.dot",
      dot: true,
      actionLabels: true,
      maxLength: tlcDump.length,
    });
    expect(dump.written.get("Counter.dot")).toBe(tlcDump);
  });

  it("stops at a dump past its most characters and writes none of it", async () => {
    const written = new Map<string, string>();
    const checked = checkFixture("counter", "Counter", "Counter", {
      loadModule: getModuleLoader("counter"),
      onPrint: () => {},
      writeFile: (path, content) => written.set(path, String(content)),
      dump: { path: "Counter.dot", dot: true, actionLabels: true, maxLength: 100 },
    });
    await expect(checked).rejects.toThrow(TlaDumpLimitError);
    await expect(checked).rejects.toThrow(
      "tla-ts can't dump a state graph within 100 characters: its dump passed them at 1 states",
    );
    expect(written.size).toBe(0);
  });

  it.each([
    {
      file: "LongStates.dot",
      dump: { path: "LongStates.dot", dot: true },
      hash: "0bae5ff7ae17db8bc9530f8340c5cecf4dbc980ff892cde985384ceaa4280e9c",
    },
    {
      file: "LongStates_liveness.dot",
      dump: { path: "LongStates.dot", dot: true },
      hash: "cac583d242f397ebabbfc937b1b2a189096c0a074c4d51d571d1c006e7df9007",
    },
    {
      file: "LongStates.dump",
      dump: { path: "LongStates.dump" },
      hash: "69c995ab52cca1e5b9f600ed06157b0b988213667959791c688a19105f5c1b1d",
    },
  ])("passes a long $file as bytes, equal to TLC's", async (long) => {
    const contents = new Map<string, string | Uint8Array>();
    await dumpFixture("state-graph", "LongStates", long.dump, {
      writeFile: (path, content) => contents.set(path, content),
    });
    const content = contents.get(long.file) ?? "";
    expect(content).toBeInstanceOf(Uint8Array);
    expect(createHash("sha256").update(content).digest("hex")).toBe(long.hash);
  });

  it("keeps a surrogate pair whole where a long dump is cut into bytes", async () => {
    const contents = new Map<string, string | Uint8Array>();
    await dumpFixture(
      "state-graph",
      "Pairs",
      { path: "Pairs.dump" },
      { writeFile: (path, content) => contents.set(path, content) },
    );
    const content = contents.get("Pairs.dump") ?? "";
    expect(
      Buffer.from(content)
        .toString()
        .codePointAt(2 ** 20 - 1),
    ).toBe(0x1f600);
    expect(createHash("sha256").update(content).digest("hex")).toBe(
      "fa8e4eee2b12afe92bcc1dc1395140fe1107ecac7275424c83fcf89a392de866",
    );
  });

  it("fingerprints the states with the polynomial that -fp picks", async () => {
    const dump = await dumpFixture(
      "counter",
      "Counter",
      { path: "Counter130.dot", dot: true, actionLabels: true },
      { fingerprintPolynomial: 130 },
    );
    expect(dump.written.get("Counter130.dot")).toBe(readTlcDump("Counter130.dot"));
  });

  it("colors every edge, self loops included, up to an invariant violation", async () => {
    const dump = await dumpFixture("water-jugs", "WaterJugs", {
      path: "WaterJugs.dot",
      dot: true,
      colorize: true,
      actionLabels: true,
    });
    expect(dump.result.status).toBe("invariant-violation");
    expect(dump.written.get("WaterJugs.dot")).toBe(readTlcDump("WaterJugs.dot"));
  });

  it("labels an edge with the values of the action's parameters", async () => {
    const dump = await dumpFixture("mutex", "Mutex", {
      path: "Mutex.dot",
      dot: true,
      colorize: true,
      actionLabels: true,
    });
    expect(dump.result.status).toBe("success");
    expect(dump.written.get("Mutex.dot")).toBe(readTlcDump("Mutex.dot"));
  });

  it("labels a state by its alias and escapes quotes and backslashes", async () => {
    const dump = await dumpFixture("state-graph", "Labels", {
      path: "Labels.dot",
      dot: true,
      colorize: true,
      actionLabels: true,
    });
    expect(dump.written.get("Labels.dot")).toBe(readTlcDump("Labels.dot"));
  });

  it("labels a successor by what its alias changes with -difftrace", async () => {
    const dump = await dumpFixture("state-graph", "Changes", {
      path: "Changes.dot",
      dot: true,
      isDiffTrace: true,
    });
    expect(dump.written.get("Changes.dot")).toBe(readTlcDump("Changes.dot"));
  });

  it("labels a successor its alias leaves as it is by what changes from the predecessor itself with -difftrace", async () => {
    const dump = await dumpFixture("state-graph", "Unaliased", {
      path: "Unaliased.dot",
      dot: true,
      isDiffTrace: true,
    });
    expect(dump.written.get("Unaliased.dot")).toBe(readTlcDump("Unaliased.dot"));
  });

  it("labels a state by the registers its alias reads as TLC writes it", async () => {
    const dump = await dumpFixture("state-graph", "Registers", {
      path: "Registers.dot",
      dot: true,
    });
    expect(dump.written.get("Registers.dot")).toBe(readTlcDump("Registers.dot"));
    expect(dump.written.get("Registers_liveness.dot")).toBe(readTlcDump("Registers_liveness.dot"));
  });

  it("writes the initial states that TLC finds as it reruns a failed one for a call stack", async () => {
    const dump = await dumpFixture("state-graph", "FailedInitial", {
      path: "FailedInitial.dot",
      dot: true,
    });
    expect(dump.written.get("FailedInitial.dot")).toBe(readTlcDump("FailedInitial.dot"));
    const nodes = dump.written.get("FailedInitial_liveness.dot")?.match(/^"-?\d+(?=\.)/gm);
    expect(nodes).toEqual(['"-686636423115914061', '"-7115858903467826205']);
  });

  it("lists the reachable states without dot", async () => {
    const dump = await dumpFixture("counter", "Counter", { path: "Counter.dump" });
    expect(dump.written.get("Counter.dump")).toBe(readTlcDump("Counter.dump"));
  });

  it("lays out wide values like -dump", async () => {
    const dump = await dumpFixture("state-graph", "Layouts", { path: "Layouts.dump" });
    expect(dump.written.get("Layouts.dump")).toBe(readTlcDump("Layouts.dump"));
  });

  it("lays out and escapes wide values in a label like -dump dot", async () => {
    const dump = await dumpFixture("state-graph", "Layouts", { path: "Layouts.dot", dot: true });
    expect(dump.written.get("Layouts.dot")).toBe(readTlcDump("Layouts.dot"));
  });

  it("lays out values nested 7, 20 and 200 levels deep like -dump", async () => {
    const dump = await dumpFixture("state-graph", "Nesting", { path: "Nesting.dump" });
    expect(dump.written.get("Nesting.dump")).toBe(readTlcDump("Nesting.dump"));
  });

  it("keeps the number of a state whose VIEW fails as -view prints it", async () => {
    const dump = await dumpFixture(
      "state-graph",
      "FailedView",
      { path: "FailedView.dump" },
      { isViewPrinted: true },
    );
    expect(dump.result.status).toBe("error");
    expect(dump.written.get("FailedView.dump")).toBe(readTlcDump("FailedView.dump"));
  });

  it("writes the stuttering steps of a liveness check like TLC 1.7.4, and plain edge labels", async () => {
    const options = { version: "1.7.4" } as const;
    const dot = await dumpFixture(
      "state-graph",
      "Picks",
      { path: "Picks174.dot", dot: true, actionLabels: true },
      options,
    );
    expect(dot.written.get("Picks174.dot")).toBe(readTlcDump("Picks174.dot"));
    const plain = await dumpFixture("state-graph", "Picks", { path: "Picks.dump" }, options);
    expect(plain.written.get("Picks.dump")).toBe(readTlcDump("Picks.dump"));
  });

  it("writes each state again as the stuttering step of a liveness check without dot", async () => {
    const dump = await dumpFixture("state-graph", "Picks", { path: "Picks.dump" });
    expect(dump.written.get("Picks.dump")).toBe(readTlcDump("Picks.dump"));
  });

  it("writes the behavior graph of a liveness check with a tableau next to the state graph", async () => {
    const dump = await dumpFixture("state-graph", "LeadsTo", { path: "LeadsTo.dot", dot: true });
    expect(dump.written.get("LeadsTo_liveness.dot")).toBe(readTlcDump("LeadsTo_liveness.dot"));
  });

  it("writes an edge of the behavior graph again when TLC replays the state whose next step fails to evaluate", async () => {
    const dump = await dumpFixture("state-graph", "FailedStep", {
      path: "FailedStep.dot",
      dot: true,
    });
    expect(dump.result.status).toBe("error");
    expect(dump.written.get("FailedStep_liveness.dot")).toBe(
      readTlcDump("FailedStep_liveness.dot"),
    );
  });

  it("writes the behavior graph of a liveness check without a tableau as a state graph", async () => {
    const dump = await dumpFixture("state-graph", "Cycle", { path: "Cycle.dot", dot: true });
    expect(dump.written.get("Cycle_liveness.dot")).toBe(readTlcDump("Cycle_liveness.dot"));
  });

  // Deviation from TLC: the writers of its branches overwrite one another in the file, which here leaves the last branch's graph alone.
  it("writes the behavior graph of every branch of a liveness check, unlike TLC", async () => {
    const dump = await dumpFixture("state-graph", "Branches", { path: "Branches.dot", dot: true });
    const graphs = dump.written.get("Branches_liveness.dot")?.split(/\n(?=digraph)/) ?? [];
    expect([graphs.length, graphs[2]]).toEqual([3, readTlcDump("Branches_liveness.dot")]);
  });

  it("writes the graph of a single TLC worker when several are asked for", async () => {
    const dump = await dumpFixture(
      "mutex",
      "Mutex",
      { path: "Mutex.dot", dot: true, colorize: true, actionLabels: true },
      { workers: 2 },
    );
    expect(dump.written.get("Mutex.dot")).toBe(readTlcDump("Mutex.dot"));
  });

  it("names edges without changing the states RandomElement chooses", async () => {
    const dump = await dumpFixture(
      "randomization",
      "RandomElementXandY",
      { path: "RandomElementXandY.dot", dot: true, colorize: true, actionLabels: true },
      { seed: 4n },
    );
    expect(dump.written.get("RandomElementXandY.dot")).toBe(readTlcDump("RandomElementXandY.dot"));
  });

  it("writes the successors again when TLC replays the state an invariant fails to evaluate in", async () => {
    const dump = await dumpFixture("state-graph", "FailedInvariant", {
      path: "FailedInvariant.dot",
      dot: true,
      actionLabels: true,
    });
    expect(dump.result.status).toBe("error");
    expect(dump.written.get("FailedInvariant.dot")).toBe(readTlcDump("FailedInvariant.dot"));
  });

  it("writes the stuttering steps and the successors the constraints exclude", async () => {
    const dump = await dumpFixture("state-graph", "Excluded", {
      path: "Excluded.dot",
      dot: true,
      colorize: true,
      actionLabels: true,
      constrained: true,
      stuttering: true,
    });
    expect(dump.written.get("Excluded.dot")).toBe(readTlcDump("Excluded.dot"));
  });

  it("rechecks a whole constraint once when writing an excluded successor", async () => {
    const written = new Map<string, string>();
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Naturals\nVARIABLE x\nInit == x = 0\nNext == x' = 1\nLimit == x = 0 /\\ x # 1 /\\ 1 \\div (1 - x) = 1\n====",
      config: "INIT Init\nNEXT Next\nCONSTRAINT Limit",
      coverage: 1,
      dump: { path: "M.dot", dot: true, actionLabels: true, constrained: true },
      writeFile: (path, content) => written.set(path, String(content)),
    });
    expect(result.status).toBe("success");
    expect(written.get("M.dot")?.match(/line .* of module M/g)).toEqual([
      "line 6, col 10 to line 6, col 45 of module M",
    ]);
    expect(result.coverage?.relations.at(-1)).toMatchObject({ distinct: 1, generated: 3 });
  });

  it.each([
    ["a list of states", {}, "", "0@1 1@2 2@3 0@3"],
    [
      "a state graph",
      { dot: true },
      "",
      "0@1 0@1 0@1 1@2 1@2 0@1 0@1 2@3 2@3 1@2 1@2 0@3 0@3 1@2 1@2",
    ],
    [
      "a state graph with stuttering steps and excluded successors",
      { dot: true, stuttering: true, constrained: true },
      "",
      "0@1 0@1 0@1 1@2 1@2 0@1 0@1 2@3 2@3 1@2 1@2 0@3 0@3 1@2 1@2 3@4 2@3 2@3",
    ],
    [
      "a behavior graph with a tableau",
      { dot: true },
      "PROPERTY Eventual",
      "0@1 0@1 0@1 0@1 0@1 1@2 1@2 0@1 0@1 0@1 1@2 1@2 0@1 1@2 0@1 0@1 0@1 0@1 2@3 2@3 1@2 1@2 0@3 0@3 1@2 1@2 1@2 1@2 1@2 1@2 1@2 2@3 2@3 1@2 2@3 0@3 0@3 1@2 0@3 2@3 2@3 2@3 2@3 2@3",
    ],
    [
      "a behavior graph without a tableau",
      { dot: true },
      "PROPERTY Repeated",
      "0@1 0@1 0@1 0@1 0@1 1@2 1@2 0@1 0@1 0@1 1@2 1@2 0@1 0@1 0@1 0@1 0@1 0@1 2@3 2@3 1@2 1@2 0@3 0@3 1@2 1@2 1@2 1@2 1@2 1@2 1@2 2@3 2@3 1@2 1@2 0@3 0@3 1@2 1@2 2@3 2@3 2@3 2@3 2@3",
    ],
  ])(
    "evaluates the VIEW each time TLC fingerprints a state to write %s",
    async (_title, dump, config, expected) => {
      const prints: string[] = [];
      await check({
        source:
          "---- MODULE M ----\nEXTENDS Integers, TLC\nVARIABLE x\nInit == x = 0\nNext == x' = x + 1 \\/ (x = 1 /\\ x' = 0)\nSpec == Init /\\ [][Next]_x\nView == <<x, PrintT(<<x, TLCGet(\"level\")>>)>>\nSmall == x < 3\nEventual == <>(x = 9)\nRepeated == []<><<x' > x>>_x\n====",
        config: `SPECIFICATION Spec\nVIEW View\nCONSTRAINT Small\nCHECK_DEADLOCK FALSE\n${config}`,
        dump: { path: "M.dot", ...dump },
        writeFile: () => {},
        onPrint: (text) => prints.push(text.replace(/^<<(\d+), (\d+)>>$/, "$1@$2")),
        onProgress: (progress) => {
          if (progress.kind === "liveness-started") prints.push("checks");
        },
      });
      expect([...prints, "checks"].join(" ").split(" checks")[0]).toBe(expected);
    },
  );

  it("writes an edge once with strict", async () => {
    const dump = await dumpFixture("state-graph", "Doubled", {
      path: "Doubled.dot",
      dot: true,
      strict: true,
    });
    expect(dump.written.get("Doubled.dot")).toBe(readTlcDump("Doubled.dot"));
  });

  // Deviation from TLC: it keys an edge by the XOR of its fingerprints and writes one self loop.
  it("keeps every self loop with strict, unlike TLC", async () => {
    const options = { path: "Excluded.dot", dot: true };
    const strict = await dumpFixture("state-graph", "Excluded", { ...options, strict: true });
    const plain = await dumpFixture("state-graph", "Excluded", options);
    expect(strict.written.get("Excluded.dot")).toBe(plain.written.get("Excluded.dot"));
  });

  // Deviation from TLC: it returns without closing the writer after an initial state fails, which leaves the header alone in the file.
  it("writes the whole graph when an initial state violates an invariant, unlike TLC", async () => {
    const written = new Map<string, string>();
    const result = await check({
      source: "---- MODULE M ----\nVARIABLE x\nInit == x = 0\nNext == x' = x\nInv == x # 0\n====",
      config: "INIT Init\nNEXT Next\nINVARIANT Inv",
      dump: { path: "M.dot", dot: true },
      writeFile: (path, content) => written.set(path, String(content)),
    });
    expect([result.status, written.get("M.dot")]).toEqual([
      "invariant-violation",
      'strict digraph DiskGraph {\nnode [shape=box,style=rounded]\nnodesep=0.35;\nsubgraph cluster_graph {\ncolor="white";\n-3406341414084290173 [label="x = 0",style = filled]\n{rank = same; -3406341414084290173;}\n}\n}',
    ]);
  });

  // Deviation from TLC: it returns without closing the liveness writers after an initial state fails, which leaves their headers alone in the file.
  it("writes the initial states of the behavior graph when an initial state violates an invariant, unlike TLC", async () => {
    const written = new Map<string, string>();
    const result = await check({
      source:
        "---- MODULE M ----\nEXTENDS Integers\nVARIABLE x\nInit == x \\in {0, 1}\nNext == x' = (x + 1) % 3\nSpec == Init /\\ [][Next]_x /\\ WF_x(Next)\nInv == x # 1\nLive == (x = 1) ~> (x = 0)\n====",
      config: "SPECIFICATION Spec\nINVARIANT Inv\nPROPERTY Live",
      dump: { path: "M.dot", dot: true },
      writeFile: (path, content) => written.set(path, String(content)),
    });
    expect([result.status, written.get("M_liveness.dot")]).toEqual([
      "invariant-violation",
      'digraph DiskGraph {\nnode [shape=box,style=rounded]\nnodesep=0.35;\nsubgraph cluster_graph {\ncolor="white";\n"-3406341414084290173.1" [style = filled] [label="x = 0\n#-3406341414084290173.1#"]\n"-686636423115914061.0" [style = filled] [label="x = 1\n#-686636423115914061.0#"]\n"-686636423115914061.1" [style = filled] [label="x = 1\n#-686636423115914061.1#"]\n}\n}',
    ]);
  });

  it.each([
    {
      failure: "the next-state relation fails on it",
      next: "x < 2 /\\ x' = x + 1 /\\ (x = 1 => Head(<<>>) = 0)",
      invariant: "x < 3",
      plain: "State 1:\nx = 0\n\nState 2:\nx = 1\n\nState 3:\nx = 0\n\nState 4:\nx = 1\n\n",
      dot: 'strict digraph DiskGraph {\nnode [shape=box,style=rounded]\nnodesep=0.35;\nsubgraph cluster_graph {\ncolor="white";\n-3406341414084290173 [label="x = 0",style = filled]\n-3406341414084290173 -> -686636423115914061 [label="",color="black",fontcolor="black"];\n-686636423115914061 [label="x = 1",tooltip="x = 1"];\n-3406341414084290173 -> -3406341414084290173 [style="dashed",color="lightgray"];\n-686636423115914061 -> -686636423115914061 [style="dashed",color="lightgray"];\n{rank = same; -3406341414084290173;}\n{rank = same; -686636423115914061;}\n}\n}',
    },
    {
      failure: "an invariant fails to evaluate on its successor",
      next: "x < 3 /\\ x' = x + 1",
      invariant: "IF x = 2 THEN x + {} = 0 ELSE TRUE",
      plain:
        "State 1:\nx = 0\n\nState 2:\nx = 1\n\nState 3:\nx = 0\n\nState 4:\nx = 2\n\nState 5:\nx = 1\n\n",
      dot: 'strict digraph DiskGraph {\nnode [shape=box,style=rounded]\nnodesep=0.35;\nsubgraph cluster_graph {\ncolor="white";\n-3406341414084290173 [label="x = 0",style = filled]\n-3406341414084290173 -> -686636423115914061 [label="",color="black",fontcolor="black"];\n-686636423115914061 [label="x = 1",tooltip="x = 1"];\n-3406341414084290173 -> -3406341414084290173 [style="dashed",color="lightgray"];\n-686636423115914061 -> -7115858903467826205 [label="",color="black",fontcolor="black"];\n-7115858903467826205 [label="x = 2",tooltip="x = 2"];\n-686636423115914061 -> -686636423115914061 [style="dashed",color="lightgray"];\n-686636423115914061 -> -7115858903467826205 [label="",color="black",fontcolor="black"];\n{rank = same; -3406341414084290173;}\n{rank = same; -686636423115914061;}\n}\n}',
    },
  ])(
    "writes a state's stuttering step when $failure, as TLC's Worker goes on to liveness",
    async (fixture) => {
      const source = `---- MODULE M ----\nEXTENDS Integers, Sequences\nVARIABLE x\nInit == x = 0\nNext == ${fixture.next}\nSpec == Init /\\ [][Next]_x /\\ WF_x(Next)\nLive == <>(x = 5)\nInv == ${fixture.invariant}\n====`;
      const getDump = async (dump: NonNullable<CheckOptions["dump"]>) => {
        const written = new Map<string, string>();
        await check({
          source,
          config: "SPECIFICATION Spec\nINVARIANT Inv\nPROPERTY Live",
          dump,
          onPrint: () => {},
          writeFile: (path, content) => written.set(path, String(content)),
        });
        return written.get(dump.path);
      };
      expect([
        await getDump({ path: "M.dump" }),
        await getDump({ path: "M.dot", dot: true, stuttering: true }),
      ]).toEqual([fixture.plain, fixture.dot]);
    },
  );

  it("leaves a snapshot that matches the finished graph", async () => {
    const dump = await dumpFixture("water-jugs", "WaterJugs", {
      path: "WaterJugs.dot",
      dot: true,
      colorize: true,
      actionLabels: true,
      snapshot: true,
    });
    expect(dump.written.get("WaterJugs_snapshot.dot")).toBe(readTlcDump("WaterJugs.dot"));
  });
});

const runCli = (args: string[]) => cli.runCliWith("counter", ["Counter.tla", "-fp", "0", ...args]);

const directories: string[] = [];

afterAll(() => {
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
});

const createDirectory = () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-dump-"));
  directories.push(directory);
  return directory;
};

describe("the CLI takes TLC's -dump flag", () => {
  it("adds the extension of the format to the file name", () => {
    const directory = createDirectory();
    runCli(["-dump", "dot,actionlabels", join(directory, "Counter")]);
    runCli(["-dump", join(directory, "Counter")]);
    expect(readFileSync(join(directory, "Counter.dot"), "utf8")).toBe(readTlcDump("Counter.dot"));
    expect(readFileSync(join(directory, "Counter.dump"), "utf8")).toBe(readTlcDump("Counter.dump"));
  });

  it("keeps the dot options of an earlier -dump when a later one gives only a file, as TLC does", () => {
    const directory = createDirectory();
    runCli([
      "-dump",
      "dot,actionlabels",
      join(directory, "First"),
      "-dump",
      join(directory, "Counter"),
    ]);
    expect(readdirSync(directory)).toEqual(["Counter.dump"]);
    expect(readFileSync(join(directory, "Counter.dump"), "utf8")).toBe(readTlcDump("Counter.dot"));
  });

  it("asks for a file name", () => {
    const result = runCli(["-dump"]);
    expect(result.status).toBe(1);
    expect(result.stdout.split("\n").slice(1)).toEqual([
      "Error: Error: A file name for dumping states required.",
      "Usage: java tlc2.TLC [-help] [-option] inputfile",
      "",
    ]);
  });

  it("leaves only the header TLC writes as it starts in the dot file of a simulation", () => {
    const directory = createDirectory();
    runCli([
      "-simulate",
      "num=1",
      "-depth",
      "3",
      "-dump",
      "dot,colorize",
      join(directory, "Counter"),
    ]);
    expect(readFileSync(join(directory, "Counter.dot"), "utf8")).toBe(
      'strict digraph DiskGraph {\nnode [shape=box,style=rounded]\nedge [colorscheme="paired12"]\nnodesep=0.35;\nsubgraph cluster_graph {\ncolor="white";\n',
    );
  });

  it("takes the options of a dot format", () => {
    const directory = createDirectory();
    runCli(["-dump", "dot,actionlabels,strict,stuttering,constrained", join(directory, "Counter")]);
    expect(readFileSync(join(directory, "Counter.dot"), "utf8")).toBe(readTlcDump("Counter.dot"));
  });

  it("labels the successors in the dot file by what changes with -difftrace", () => {
    const directory = createDirectory();
    cli.runCliWith("state-graph", [
      "Changes.tla",
      "-fp",
      "0",
      "-difftrace",
      "-dump",
      "dot",
      join(directory, "Changes"),
    ]);
    expect(readFileSync(join(directory, "Changes.dot"), "utf8")).toBe(readTlcDump("Changes.dot"));
  });

  it("names the liveness graph after the dot file", () => {
    const directory = createDirectory();
    cli.runCliWith("state-graph", [
      "LeadsTo.tla",
      "-fp",
      "0",
      "-dump",
      "dot",
      join(directory, "LeadsTo"),
    ]);
    expect(readFileSync(join(directory, "LeadsTo_liveness.dot"), "utf8")).toBe(
      readTlcDump("LeadsTo_liveness.dot"),
    );
  });
});
