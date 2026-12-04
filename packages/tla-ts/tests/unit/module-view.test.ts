import { describe, expect, it } from "vite-plus/test";
import type { OperatorLevels } from "../../src/levels";
import { tokenize } from "../../src/lexer";
import { createModuleView, getViewTables } from "../../src/module-view";
import { parseModuleTokens } from "../../src/parser";

const TEXT = `---- MODULE Prepared ----
Kept == 1
LeftOut == 2
Read(x) == Kept + x
====
`;

const getPrepared = () => {
  const tokens = tokenize(TEXT);
  const module = parseModuleTokens(TEXT, tokens);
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

describe("make a view of a prepared module that brings its texts", () => {
  it("reads no unit's texts", () => {
    const prepared = getPrepared();
    const tables = getViewTables(prepared);
    const view = createModuleView({
      ...prepared,
      texts: { parsed: ["Kept"], strings: [] },
      viewTables: {
        ...tables,
        get unitTextsInOrder(): typeof tables.unitTextsInOrder {
          throw new Error("a view read the texts of each unit");
        },
      },
    })(["Read"]);
    expect(view.texts).toEqual({ parsed: ["Kept"], strings: [] });
  });
});
