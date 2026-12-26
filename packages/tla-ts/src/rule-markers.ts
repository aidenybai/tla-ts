const RULE_CODE = /\/\*rule (.*?)\*\/.*?\/\*end\*\//gsu;
const COMMENT = /\/\*.*?\*\//gsu;

/** Generated code with each marked part replaced by its rule. */
export const toRule = (code: string) => code.replaceAll(RULE_CODE, "$1").replaceAll(COMMENT, "");

/** Marks generated code that the rule engine does in one step. */
export const withRule = (rule: string, code: string) =>
  `/*rule ${toRule(rule)}*/ ${code.replaceAll(/\/\*rule .*?\*\/|\/\*end\*\//gsu, "")} /*end*/`;
