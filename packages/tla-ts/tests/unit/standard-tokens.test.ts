import { describe, expect, it } from "vite-plus/test";
import { scanTokens, tokenize } from "../../src/lexer";
import { SANY_174_STANDARD_MODULES, SANY_STANDARD_MODULES } from "../../src/sany/modules";

describe("the stored tokens of the standard modules", () => {
  it("are the tokens the lexer scans from each standard module", () => {
    for (const modules of [SANY_STANDARD_MODULES, SANY_174_STANDARD_MODULES]) {
      for (const text of modules.values()) {
        expect(tokenize(text)).toStrictEqual(scanTokens(text, false));
      }
    }
  });
});
