import { describe, expect, it } from "vite-plus/test";
import { parseConfig } from "../../src/config";
import { scanTokens, tokenize } from "../../src/lexer";
import { SANY_174_STANDARD_MODULES, SANY_STANDARD_MODULES } from "../../src/sany/modules";
import { createTlcOrder } from "../../src/tlc/order";

describe("the stored tokens of the standard modules", () => {
  it("are the tokens the lexer scans from each standard module", () => {
    for (const modules of [SANY_STANDARD_MODULES, SANY_174_STANDARD_MODULES]) {
      for (const text of modules.values()) {
        expect(tokenize(text)).toStrictEqual(scanTokens(text, { isTlapm: false }));
      }
    }
  });

  it("give TLC's order of strings that the texts of the standard modules give", () => {
    const root = `---- MODULE Root ----\nEXTENDS ${[...SANY_STANDARD_MODULES.keys()].join(", ")}\n====`;
    const getOrder = (getStandardText: (text: string) => string | undefined) =>
      createTlcOrder(root, (name) => {
        const text = SANY_STANDARD_MODULES.get(name);
        return text === undefined ? `---- MODULE ${name} ----\n====` : getStandardText(text);
      }).getStringOrder(parseConfig(""), [], []);
    expect(getOrder(() => undefined)).toStrictEqual(getOrder((text) => `${text}\n`));
  });
});
