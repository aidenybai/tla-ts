import { describe, expect, it } from "vite-plus/test";
import type { OperatorLevels } from "../../src/levels";
import { tokenize } from "../../src/lexer";
import { createModuleView } from "../../src/module-view";
import { parse } from "../../src/parser";

const TEXT = `---- MODULE Prepared ----
Kept == 1
LeftOut == 2
Read(x) == Kept + x
====
`;

const getPrepared = () => {
  const tokens = tokenize(TEXT);
  const module = parse(TEXT, "tlc", tokens);
  const getDefinition = (name: string) => {
    const definition = module.definitions.find((item) => item.name === name);
    if (definition === undefined) throw new Error(`Prepared has no definition ${name}`);
    return definition;
  };
  const leftOut = getDefinition("LeftOut");
  const levels = Object.defineProperties<(OperatorLevels | undefined)[]>(
    [],
    Object.fromEntries(
      module.definitions.map((definition, index) => [
        index,
        {
          get: () => {
            if (definition === leftOut) throw new Error("a view read LeftOut's levels");
            return undefined;
          },
          enumerable: true,
        },
      ]),
    ),
  );
  const values = new Map([
    [getDefinition("Kept"), 1],
    [leftOut, 2],
  ]);
  return { name: "Prepared", text: TEXT, tokens, module, levels, values };
};

describe("make a view of a prepared module", () => {
  it("keeps a source line together and follows its reads unless the name is a leaf", () => {
    const text = `---- MODULE SharedLine ----
Unused == 0
Value == 1
First == 2 Second == Value
(* attached *) Alias == Second
Read == Alias
====
`;
    const tokens = tokenize(text);
    const module = parse(text, "tlc", tokens);
    const view = createModuleView({ name: module.name, text, tokens, module, levels: undefined });
    expect(view(["First"]).module.definitions.map((definition) => definition.name)).toEqual([
      "Value",
      "First",
      "Second",
      "Alias",
    ]);
    const leaf = view(["Read"], ["Alias"]);
    expect(leaf.module.definitions.map((definition) => definition.name)).toEqual([
      "First",
      "Second",
      "Alias",
      "Read",
    ]);
    expect(leaf.text).toBe(text.replace("Unused == 0", "").replace("Value == 1", ""));
    expect(view(["First", "Alias"], ["Alias"]).text).toBe(view(["First"]).text);
  });

  it("shares a value's definition across views and their unit lists", () => {
    const view = createModuleView(getPrepared());
    const kept = view(["Kept"]).module.definitions[0];
    const read = view(["Read"]);
    expect(read.module.definitions[0]).toBe(kept);
    const unit = read.module.units[0];
    expect(unit.kind === "Definition" && unit.definition).toBe(kept);
    expect(read.values?.get(kept)).toBe(1);
  });

  it("keeps the values and levels of the definitions it keeps", () => {
    const view = createModuleView(getPrepared())(["Read"]);
    expect(view.module.definitions.map((definition) => definition.name)).toEqual(["Kept", "Read"]);
    expect([...(view.values ?? [])].map((entry) => [entry[0].name, entry[1]])).toEqual([
      ["Kept", 1],
    ]);
    expect(view.levels).toEqual([undefined, undefined]);
  });

  it("reads LeftOut's where it keeps LeftOut", () => {
    expect(() => createModuleView(getPrepared())(["Read", "LeftOut"])).toThrow(
      "a view read LeftOut's levels",
    );
  });
});
