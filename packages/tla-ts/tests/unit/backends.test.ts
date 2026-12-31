import { spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  chmodSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, expect, it, onTestFinished } from "vite-plus/test";
import { prove, type Backend, type ProveOptions } from "../../src";
import { TlaMissingBackendError, TlaProverError } from "../../src/errors";
import { findSolvers, findTlapsDirectories } from "../../src/prover/find-solvers";
import { runPipeline } from "../../src/prover/run-process";
import { openSolverPool } from "../../src/prover/solver-pool";

const proveTheorem = async (
  theorem: string,
  options: Pick<ProveOptions, "backends" | "workers" | "cache"> = {},
) => {
  const source = `---- MODULE M ----\nEXTENDS Naturals, TLAPS\nVARIABLE x\n${theorem}\n====\n`;
  const result = await prove({ source, cache: false, ...options });
  return result.obligations.filter((obligation) => obligation.status !== "trivial");
};

const blockThread = (milliseconds: number) =>
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);

const useDirectory = () => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-backends-"));
  const originalPath = process.env.PATH;
  onTestFinished(() => {
    process.env.PATH = originalPath;
    rmSync(directory, { recursive: true });
  });
  return directory;
};

const useTools = (tools: Record<string, string>) => {
  const directory = useDirectory();
  for (const [name, path] of Object.entries(tools)) symlinkSync(path, join(directory, name));
  process.env.PATH = directory;
};

const useScripts = (scripts: Record<string, string>) => {
  const directory = useDirectory();
  for (const [name, script] of Object.entries(scripts))
    writeFileSync(join(directory, name), `#!/bin/sh\n${script}\n`, { mode: 0o755 });
  process.env.PATH = [directory, "/usr/bin", "/bin"].join(delimiter);
  return directory;
};

const isAlive = (pid: string) => {
  const state = spawnSync("ps", ["-o", "stat=", "-p", pid.trim()], { encoding: "utf8" }).stdout;
  return /^[^Z]/.test(state);
};

const getPath = (solver: "z3" | "cvc5") => {
  const lookup = findSolvers(process.env)[solver];
  if (lookup.kind === "missing") throw new Error(`${solver} is not installed`);
  return lookup.paths[0];
};

const SUBSET_CHAIN =
  "THEOREM \\A R, S, T : (\\A y \\in R : y \\in S) /\\ (\\A y \\in S : y \\in T) => (\\A y \\in R : y \\in T)";

describe("prove runs the backends it's given", () => {
  it.each<Backend>([
    "smt",
    "z3",
    "cvc5",
    "verit",
    "yices",
    "zenon",
    "isabelle",
    "spass",
    "tptp",
    "zipper",
  ])("proves a theorem with %s", async (backend) => {
    expect(await proveTheorem(`${SUBSET_CHAIN} OBVIOUS`, { backends: [backend] })).toMatchObject([
      { status: "proved", prover: backend },
    ]);
  });

  it.each<Backend>(["z3", "cvc5", "zenon", "isabelle", "spass", "tptp", "zipper"])(
    "doesn't prove a false theorem with %s",
    async (backend) => {
      expect(
        await proveTheorem("THEOREM \\A y : y = {} OBVIOUS", {
          backends: [{ name: backend, timeLimitMs: 500 }],
        }),
      ).toMatchObject([{ status: "failed", reason: expect.stringContaining(backend) }]);
    },
  );

  it.each<Backend>(["z3", "cvc5", "verit"])("proves linear arithmetic with %s", async (backend) => {
    expect(
      await proveTheorem("THEOREM \\A y \\in Nat : y + 1 > y OBVIOUS", { backends: [backend] }),
    ).toMatchObject([{ status: "proved", prover: backend }]);
  });

  it.each<Backend>(["spass", "tptp", "zipper"])(
    "converts IF terms and Booleans used as values for %s",
    async (backend) => {
      expect(
        await proveTheorem(
          "THEOREM ASSUME NEW p \\in BOOLEAN, NEW S, NEW T PROVE (IF p THEN S ELSE T) \\in {S, T} /\\ p \\in {TRUE, FALSE} OBVIOUS",
          { backends: [backend] },
        ),
      ).toMatchObject([{ status: "proved", prover: backend }]);
    },
  );

  it("doesn't trust Zenon's wrong rule for a subset of an intersection", async () => {
    const subset = (theorem: string) => proveTheorem(theorem, { backends: ["zenon"] });
    expect(await subset("THEOREM \\A A, B : A \\subseteq (B \\cap A) OBVIOUS")).toMatchObject([
      { status: "failed" },
    ]);
    expect(await subset("THEOREM \\A A, B : (A \\cap B) \\subseteq A OBVIOUS")).toMatchObject([
      { status: "proved" },
    ]);
  });

  it.each<Backend>(["spass", "tptp", "zipper"])(
    "doesn't prove with %s that a negative quotient is a natural number",
    async (backend) => {
      const divide = (goal: string) =>
        proveTheorem(`THEOREM ${goal} OBVIOUS`, {
          backends: [{ name: backend, timeLimitMs: 500 }],
        });
      expect(await divide("(0 - 1) \\div 1 \\in Nat")).toMatchObject([{ status: "failed" }]);
      expect(await divide("\\A y \\in Nat : y \\div 2 \\in Nat")).toMatchObject([
        { status: "proved" },
      ]);
    },
  );

  it.each([
    ["zenon", "Zenon"],
    ["isabelle", 'IsaM("(auto intro: bChooseI2)")'],
  ])("proves with %s that a bounded CHOOSE picks a member", async (prover, method) => {
    expect(
      await proveTheorem(
        `THEOREM ASSUME NEW S, NEW x \\in S PROVE (CHOOSE y \\in S : TRUE) \\in S BY ${method}`,
      ),
    ).toContainEqual(expect.objectContaining({ status: "proved", prover }));
  });

  it("tries them in order", async () => {
    const arithmetic = "THEOREM \\A y \\in Nat : y + 1 > y OBVIOUS";
    expect(await proveTheorem(arithmetic, { backends: ["zenon", "cvc5", "z3"] })).toMatchObject([
      { prover: "cvc5" },
    ]);
    expect(await proveTheorem(arithmetic, { backends: ["z3", "cvc5"] })).toMatchObject([
      { prover: "z3" },
    ]);
  });

  it("sends a step that cites PTL to LS4 whatever the default backends are", async () => {
    expect(
      await proveTheorem("THEOREM [](x = 1) => <>(x = 1) BY PTL", { backends: ["zenon"] }),
    ).toMatchObject([{ status: "proved", prover: "ls4" }]);
  });

  it("reports how each backend failed", async () => {
    expect(
      await proveTheorem("THEOREM x = 1 OBVIOUS", {
        backends: [{ name: "z3", timeLimitMs: 200 }, "zenon", "isabelle"],
      }),
    ).toMatchObject([
      {
        status: "failed",
        reason:
          "z3 timed out after 0.2 s, zenon exited with code 12: Zenon error: exhausted search space without finding a proof, isabelle exited with code 1: Failed to apply initial proof method",
      },
    ]);
  });
});

describe("prove hands a module to tlapm", () => {
  it("reports the prover tlapm used for each obligation", async () => {
    expect(
      await proveTheorem(
        `${SUBSET_CHAIN} BY Zenon\nTHEOREM [](x = 1) => <>(x = 1) BY PTL\nTHEOREM x \\in Nat => x + 1 > x OBVIOUS`,
        { backends: "tlapm" },
      ),
    ).toMatchObject([
      { status: "proved", prover: "zenon" },
      { status: "proved", prover: "ls4" },
      { status: "proved", prover: "smt" },
    ]);
  });

  it("names the obligation tlapm was checking when it died", async () => {
    useScripts({
      tlapm:
        "printf '@!!BEGIN\\n@!!type:obligation\\n@!!id:1\\n@!!loc:4:14:4:21\\n@!!status:to be proved\\n@!!END\\n' >&2; kill -9 $$",
    });
    expect(await proveTheorem("THEOREM TRUE OBVIOUS", { backends: "tlapm" })).toMatchObject([
      { reason: "tlapm was killed by SIGKILL before it finished this obligation" },
    ]);
  });

  it("reports the obligations tlapm fails", async () => {
    expect(await proveTheorem("THEOREM x = 1 BY Zenon", { backends: "tlapm" })).toMatchObject([
      { status: "failed", reason: expect.stringContaining("zenon failed") },
    ]);
  });

  it("says where to get tlapm when it isn't installed", async () => {
    useTools({});
    await expect(proveTheorem("THEOREM TRUE OBVIOUS", { backends: "tlapm" })).rejects.toThrow(
      new TlaMissingBackendError(
        "tlapm is not installed. Get TLAPS from https://github.com/tlaplus/tlapm/releases and put tlapm on the PATH.",
      ),
    );
  });
});

describe("prove finds the installed backends", () => {
  it("names the solver to install when a requested one is missing", async () => {
    useTools({});
    await expect(proveTheorem("THEOREM TRUE OBVIOUS", { backends: ["cvc5"] })).rejects.toThrow(
      new TlaMissingBackendError(
        "cvc5 is not installed. Get it from https://github.com/cvc5/cvc5/releases and put it on the PATH.",
      ),
    );
  });

  it("skips a PATH directory it can't read", async () => {
    const directory = useDirectory();
    chmodSync(directory, 0o600);
    process.env.PATH = [directory, process.env.PATH].join(delimiter);
    expect(await proveTheorem("THEOREM x = x OBVIOUS")).toMatchObject([{ status: "proved" }]);
  });

  it.each([
    [{ workers: Number.NaN }, "workers must be a positive integer, not NaN"],
    [{ workers: 0 }, "workers must be a positive integer, not 0"],
    [
      { backends: [{ name: "z3" as const, timeLimitMs: Number.NaN }] },
      "timeLimitMs must be a positive number, not NaN",
    ],
    [
      { backends: [{ name: "z3" as const, timeLimitMs: 0 }] },
      "timeLimitMs must be a positive number, not 0",
    ],
  ])("rejects the options %o", async (options, message) => {
    await expect(proveTheorem("THEOREM TRUE OBVIOUS", options)).rejects.toThrow(
      new TlaProverError(message),
    );
  });

  it("rejects an empty list of backends", async () => {
    await expect(proveTheorem("THEOREM TRUE OBVIOUS", { backends: [] })).rejects.toThrow(
      TlaMissingBackendError,
    );
  });

  it("reports an obligation as unsupported when none of the default backends is installed", async () => {
    useTools({});
    const [obligation] = await proveTheorem("THEOREM x = x OBVIOUS");
    expect(obligation).toMatchObject({
      status: "unsupported",
      reason: expect.stringMatching(/^No SMT solver is installed\..*Zenon is not.*Isabelle/s),
    });
  });

  it("skips the default backends that are missing", async () => {
    useTools({ z3: getPath("z3") });
    expect(await proveTheorem("THEOREM x = x OBVIOUS")).toMatchObject([
      { status: "proved", prover: "smt" },
    ]);
  });

  it("uses another SMT solver for smt when Z3 is missing", async () => {
    useTools({ cvc5: getPath("cvc5") });
    expect(await proveTheorem("THEOREM x \\in Nat => x + 1 > x OBVIOUS")).toMatchObject([
      { status: "proved", prover: "smt" },
    ]);
  });

  it("looks in TLAPS's own directory before the PATH", () => {
    const [directory] = findTlapsDirectories(process.env);
    const lookup = findSolvers({ PATH: ["/usr/bin", process.env.PATH].join(delimiter) }).zenon;
    expect(lookup).toMatchObject({ paths: [join(directory, "backends/bin/zenon")] });
  });

  it("fails the obligation when the solver can't run", async () => {
    useScripts({ cvc5: "exit 1" });
    expect(await proveTheorem("THEOREM x = x OBVIOUS", { backends: ["cvc5"] })).toMatchObject([
      { status: "failed", reason: "cvc5 exited with code 1" },
    ]);
  });
});

describe("prove survives solvers that misbehave", () => {
  it("doesn't take a message that starts with unsat for a proof", async () => {
    useScripts({ z3: "echo 'unsatisfied dependency: libgmp'; exit 127" });
    expect(await proveTheorem("THEOREM x = 1 OBVIOUS", { backends: ["z3"] })).toMatchObject([
      {
        status: "failed",
        reason: "z3 exited with code 127: unsatisfied dependency: libgmp",
      },
    ]);
  });

  it("doesn't trust LS4 once ptl_to_trp has failed", async () => {
    useScripts({ ptl_to_trp: "echo 'and(['; exit 1", ls4: "cat > /dev/null; echo UNSAT" });
    expect(await proveTheorem("THEOREM [](x = 1) BY PTL")).toMatchObject([
      { status: "failed", reason: "ls4 exited with code 1: UNSAT" },
    ]);
  });

  it("kills what a solver's wrapper script started", async () => {
    const directory = useScripts({ z3: `sleep 60 & echo $! > "$(dirname "$0")/pid"; wait` });
    expect(
      await proveTheorem("THEOREM x = 1 OBVIOUS", {
        backends: [{ name: "z3", timeLimitMs: 1500 }],
      }),
    ).toMatchObject([{ reason: "z3 timed out after 1.5 s" }]);
    expect(isAlive(readFileSync(join(directory, "pid"), "utf8"))).toBe(false);
  });

  it("runs many proofs at once without a listener warning", async () => {
    useScripts({ z3: "echo unsat" });
    const warnings: string[] = [];
    const onWarning = (warning: Error) => warnings.push(warning.message);
    process.on("warning", onWarning);
    onTestFinished(() => {
      process.removeListener("warning", onWarning);
    });
    const limit = process.getMaxListeners();
    const proofs = await Promise.all(
      Array.from({ length: 12 }, () =>
        proveTheorem("THEOREM x = 1 OBVIOUS", { backends: ["z3"], workers: 12 }),
      ),
    );
    expect(proofs.flat().map((obligation) => obligation.status)).toEqual(Array(12).fill("proved"));
    expect(warnings).toEqual([]);
    expect(process.getMaxListeners()).toBe(limit);
  });
});

describe("prove keeps SMT solvers running", () => {
  const EASY = "THEOREM x = x OBVIOUS\nTHEOREM 1 + 1 = 2 OBVIOUS";
  const HARD = "THEOREM x = 1 OBVIOUS";
  const Z3_ONLY = { backends: [{ name: "z3" as const, timeLimitMs: 1500 }], workers: 1 };

  const useCounted = (name: "z3" | "cvc5") => {
    const directory = useScripts({
      [name]: `echo $$ >> "$(dirname "$0")/pids"; exec ${getPath(name)} "$@"`,
    });
    return () => readFileSync(join(directory, "pids"), "utf8").trim().split("\n");
  };

  it.each(["z3", "cvc5"] as const)("asks one %s about every obligation", async (name) => {
    const getPids = useCounted(name);
    expect(await proveTheorem(EASY, { backends: [name], workers: 1 })).toMatchObject([
      { status: "proved" },
      { status: "proved" },
    ]);
    expect(getPids()).toHaveLength(1);
    expect(getPids().filter(isAlive)).toEqual([]);
  });

  it.each(["z3", "cvc5"] as const)(
    "doesn't let %s use what an earlier obligation assumed",
    async (name) => {
      expect(
        await proveTheorem(`THEOREM ASSUME x = 1 PROVE x = 1 OBVIOUS\n${HARD}`, {
          backends: [{ name, timeLimitMs: 300 }],
          workers: 1,
        }),
      ).toMatchObject([{ status: "proved" }, { status: "failed" }]);
    },
  );

  it("starts Z3 again after a time limit", async () => {
    const getPids = useCounted("z3");
    expect(await proveTheorem(`${HARD}\n${EASY}`, Z3_ONLY)).toMatchObject([
      { status: "failed", reason: "z3 timed out after 1.5 s" },
      { status: "proved" },
      { status: "proved" },
    ]);
    expect(getPids()).toHaveLength(2);
    expect(getPids().filter(isAlive)).toEqual([]);
  });

  it("asks a new Z3 when the one it kept dies", async () => {
    const directory = useScripts({
      z3: `cd "$(dirname "$0")"
[ -e answered ] && exec ${getPath("z3")} "$@"
while read -r line; do case "$line" in
  '(check-sat)') if [ -e answered ]; then touch died; kill -9 $$; fi; echo unsat;;
  '(echo '*) marker=\${line#*\\"}; touch answered; echo "\${marker%\\"*}";;
esac; done`,
    });
    expect(await proveTheorem(EASY, { backends: ["z3"], workers: 1 })).toMatchObject([
      { status: "proved" },
      { status: "proved" },
    ]);
    expect(existsSync(join(directory, "died"))).toBe(true);
  });

  it("starts the next prover while a slow one is still running", async () => {
    const directory = useScripts({
      z3: `cd "$(dirname "$0")"; until [ -e started ]; do sleep 0.05; done; touch overlapped; echo unknown`,
      zenon: `touch "$(dirname "$0")/started"; printf '(* PROOF-FOUND *)\\n(* END-PROOF *)\\n'`,
    });
    expect(await proveTheorem(HARD, { backends: ["z3", "zenon"], workers: 2 })).toMatchObject([
      { status: "proved", prover: "zenon" },
    ]);
    expect(existsSync(join(directory, "overlapped"))).toBe(true);
  });
});

describe("runPipeline controls the processes it starts", () => {
  const run = (script: string) => ({ path: "/bin/sh", args: ["-c", script] });

  it("kills a process at its time limit", async () => {
    const result = await runPipeline([run("echo started; exec sleep 60")], { timeLimitMs: 200 });
    expect(result).toMatchObject({ ending: "timed out", output: "started\n" });
    expect(result.timeUsedMs).toBeLessThan(5000);
  });

  it("kills what a command leaves running", async () => {
    const result = await runPipeline([run("sleep 60 & echo $!")], {});
    expect(result.failure).toBeUndefined();
    expect(isAlive(result.output)).toBe(false);
  });

  it("keeps an answer that Node hears of after the time limit", async () => {
    const running = runPipeline([run("echo done")], { timeLimitMs: 300 });
    blockThread(500);
    expect(await running).toMatchObject({ ending: "complete", output: "done\n" });
  });

  it("doesn't count the time in which it couldn't feed a command", async () => {
    const running = runPipeline([run("echo input"), run("cat")], { timeLimitMs: 1000 });
    blockThread(1100);
    expect(await running).toMatchObject({ ending: "complete", output: "input\n" });
  });

  it("doesn't count the time in which it couldn't feed a solver that it keeps", async () => {
    const stopping = new AbortController();
    onTestFinished(() => stopping.abort());
    const askPool = openSolverPool(stopping.signal);
    const running = askPool(
      { path: "/usr/bin/grep", args: ["--line-buffered", "^(echo"] },
      undefined,
      "(assert true)\n".repeat(20_000),
      { timeLimitMs: 1000 },
    );
    blockThread(1100);
    expect(await running).toMatchObject({ ending: "complete" });
  });

  it("ends a command at its time limit after the thread was blocked", async () => {
    const running = runPipeline([run("echo input"), run("cat; exec sleep 60")], {
      timeLimitMs: 300,
    });
    blockThread(500);
    expect(await running).toMatchObject({ ending: "timed out" });
  });

  it("stops a command that never stops writing", async () => {
    const result = await runPipeline([run("yes")], {});
    expect(result).toMatchObject({
      ending: "cut off",
      failure: "wrote more than 268435456 bytes",
    });
  });

  it("kills a process when its signal aborts", async () => {
    const controller = new AbortController();
    const running = runPipeline([run("exec sleep 60")], { signal: controller.signal });
    controller.abort(new Error("cancelled"));
    await expect(running).rejects.toThrow("cancelled");
  });

  it("feeds each command's output to the next and reports the first that fails", async () => {
    const result = await runPipeline([run("echo input; echo why >&2; exit 3"), run("cat")], {});
    expect(result).toMatchObject({
      output: "input\n",
      errorOutput: "why\n",
      failure: "exited with code 3",
      ending: "cut off",
    });
  });

  it("survives a command that stops before it reads its input", async () => {
    const result = await runPipeline([run("yes | head -c 1000000"), run("echo done")], {});
    expect(result.output).toBe("done\n");
  });
});

describe("prove keeps results for the next run", () => {
  const HARD = "THEOREM x = 1 OBVIOUS";

  const useZ3 = (script: string) => {
    const directory = useScripts({ z3: `echo run >> "$(dirname "$0")/runs"; ${script}` });
    const runs = join(directory, "runs");
    return {
      directory,
      cache: join(directory, "cache"),
      countRuns: () => (existsSync(runs) ? readFileSync(runs, "utf8").split("\n").length - 1 : 0),
    };
  };

  const proveHard = (cache: string | false, timeLimitMs = 1000) =>
    proveTheorem(HARD, { backends: [{ name: "z3", timeLimitMs }], cache });

  it("doesn't ask again about what it proved", async () => {
    const z3 = useZ3("echo unsat");
    for (let run = 0; run < 2; run++)
      expect(await proveHard(z3.cache)).toMatchObject([{ status: "proved", prover: "z3" }]);
    expect(z3.countRuns()).toBe(1);
  });

  it("doesn't ask again about a failure when it has the same time", async () => {
    const z3 = useZ3("exec sleep 60");
    expect(await proveHard(z3.cache, 1500)).toMatchObject([
      { status: "failed", reason: "z3 timed out after 1.5 s" },
    ]);
    expect(await proveHard(z3.cache, 1500)).toMatchObject([
      { status: "failed", reason: "z3 timed out after 1.5 s on an earlier run" },
    ]);
    expect(z3.countRuns()).toBe(1);
  });

  it("asks again about a failure when it has more time", async () => {
    const z3 = useZ3("exec sleep 60");
    expect(await proveHard(z3.cache, 100)).toMatchObject([
      { status: "failed", reason: "z3 timed out after 0.1 s" },
    ]);
    expect(await proveHard(z3.cache, 1500)).toMatchObject([
      { status: "failed", reason: "z3 timed out after 1.5 s" },
    ]);
  });

  it("asks again when the solver has changed", async () => {
    const z3 = useZ3("echo unsat");
    await proveHard(z3.cache);
    writeFileSync(join(z3.directory, "z3"), "#!/bin/sh\necho unknown\n");
    expect(await proveHard(z3.cache)).toMatchObject([
      { status: "failed", reason: "z3 answered unknown" },
    ]);
  });

  it("doesn't keep the failure of a solver that crashed", async () => {
    const z3 = useZ3("kill -9 $$");
    for (let run = 0; run < 2; run++)
      expect(await proveHard(z3.cache)).toMatchObject([
        { status: "failed", reason: "z3 was killed by SIGKILL" },
      ]);
    expect(z3.countRuns()).toBe(2);
  });

  it("ignores the lines of a damaged cache", async () => {
    const z3 = useZ3("echo unknown");
    await proveHard(z3.cache);
    const path = join(z3.cache, "results");
    const line = readFileSync(path, "utf8").trim();
    writeFileSync(
      path,
      `\u0000\ufffd\n${line.slice(0, 64)} prove\n${line.slice(0, 63)} proved\n${line.slice(0, 40)}`,
    );
    expect(await proveHard(z3.cache)).toMatchObject([
      { status: "failed", reason: "z3 answered unknown" },
    ]);
    expect(await proveHard(z3.cache)).toMatchObject([
      { status: "failed", reason: "z3 answered unknown on an earlier run" },
    ]);
  });

  it("proves without a cache it can't write", async () => {
    const z3 = useZ3("echo unsat");
    writeFileSync(z3.cache, "");
    const warning = once(process, "warning");
    expect(await proveHard(z3.cache)).toMatchObject([{ status: "proved" }]);
    expect(await warning).toMatchObject([
      { message: `tla-ts can't write ${join(z3.cache, "results")}: EEXIST` },
    ]);
  });
});
