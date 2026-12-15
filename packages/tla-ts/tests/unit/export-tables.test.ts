import { describe, expect, it } from "vite-plus/test";
import { parseConfig } from "../../src/config";
import { ExportTables } from "../../src/export-tables";
import { check } from "../../src/parallel";
import { createCheckEnvironment, reportStartup } from "../../src/search";

describe("the conversions shared by export checks", () => {
  const getModel = (read: string) => {
    const tables = new ExportTables();
    tables.addReader("Arguments", "argument", "Calls");
    tables.addReader("Calls", "call", "Early");
    tables.addReader("Calls", "call", "Last");
    return {
      source: String.raw`---- MODULE Inputs ----
EXTENDS TLC
VARIABLE result
Arguments == TLCEval([v \in {1, 2} |-> [args |-> <<v>>]])
Calls == TLCEval([v \in {1, 2} |-> [thrown |-> <<v>>, changed |-> v = 2, converted |-> Arguments[v]]])
Early == TLCEval([v \in {1, 2} |-> IF Calls[v].converted.args = <<1>> THEN ${read} ELSE v])
Last == TLCEval([v \in {1, 2} |-> Calls[v].converted.args])
Init == result = <<Calls[1].thrown, Calls[2].changed, Early[1], Last[2]>>
Next == UNCHANGED result
Correct == result = <<<<1>>, TRUE, 1, <<2>>>>
====`,
      config: "INIT Init\nNEXT Next\nINVARIANT Correct",
      exportChecks: { tables, mark: () => {} },
    };
  };

  it("keeps each outcome without retaining the arguments in startup values or TLCEval", async () => {
    const model = getModel("v");
    const config = parseConfig(model.config);
    const spec = createCheckEnvironment(config, model, () => {}).specification;
    reportStartup(spec, config, undefined);
    const environment = spec.environment;
    const retained = new Map<string, boolean[]>();
    for (const [definition, index] of environment.facts.ids) {
      if (definition.name !== "Arguments" && definition.name !== "Calls") continue;
      retained.set(definition.name, [
        environment.startupValues[index] !== undefined,
        environment.tlcEvalValues.has(definition.body),
      ]);
    }
    expect(retained.get("Arguments")).toEqual([false, false]);
    expect(retained.get("Calls")).toEqual([true, false]);
    expect((await check(model)).status).toBe("success");
  });

  it("retries an earlier reader that failed before the last reader finished", async () => {
    const result = await check(getModel("TLCGet(42)"));
    expect(result.status).toBe("error");
    expect(result.failure?.message).toContain("TLCGet(42) was undefined.");
  });
});
