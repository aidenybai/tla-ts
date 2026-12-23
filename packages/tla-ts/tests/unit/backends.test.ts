import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { describe, expect, it, onTestFinished } from "vite-plus/test";
import { prove, type Backend, type ProveOptions } from "../../src";
import { TlaMissingBackendError } from "../../src/errors";
import { findSolvers, findTlapsDirectories } from "../../src/prover/find-solvers";
import { runPipeline } from "../../src/prover/run-process";

const proveTheorem = async (
  theorem: string,
  options: Pick<ProveOptions, "backends" | "signal"> = {},
) => {
  const source = `---- MODULE M ----\nEXTENDS Naturals, TLAPS\nVARIABLE x\n${theorem}\n====\n`;
  const result = await prove({ source, ...options });
  return result.obligations.filter((obligation) => obligation.status !== "trivial");
};

const useTools = (tools: Record<string, string>) => {
  const directory = mkdtempSync(join(tmpdir(), "tla-ts-backends-"));
  const originalPath = process.env.PATH;
  onTestFinished(() => {
    process.env.PATH = originalPath;
    rmSync(directory, { recursive: true });
  });
  for (const [name, path] of Object.entries(tools)) symlinkSync(path, join(directory, name));
  process.env.PATH = directory;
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
    useTools({ z3: "/etc/passwd", cvc5: "/bin/false" });
    expect(await proveTheorem("THEOREM x = x OBVIOUS", { backends: ["cvc5"] })).toMatchObject([
      { status: "failed", reason: "cvc5 exited with code 1" },
    ]);
  });
});

describe("runPipeline controls the processes it starts", () => {
  const run = (script: string) => ({ path: "/bin/sh", args: ["-c", script] });

  it("kills a process at its time limit", async () => {
    const result = await runPipeline([run("echo started; exec sleep 60")], { timeLimitMs: 200 });
    expect(result).toMatchObject({ isTimedOut: true, output: "started\n" });
    expect(result.timeUsedMs).toBeLessThan(5000);
  });

  it("kills what a shell command started", async () => {
    const result = await runPipeline([run("sleep 60 & echo $!; wait")], {
      timeLimitMs: 200,
      isGroupKilled: true,
    });
    await expect
      .poll(() => runPipeline([run(`ps -o stat= -p ${result.output.trim()} | grep -v Z`)], {}))
      .toMatchObject({ output: "" });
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
    });
  });

  it("survives a command that stops before it reads its input", async () => {
    const result = await runPipeline([run("yes | head -c 1000000"), run("echo done")], {});
    expect(result.output).toBe("done\n");
  });
});
