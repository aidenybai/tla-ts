import { basename } from "node:path";

export interface NodeWarning {
  type: string;
  code: string | undefined;
  message: string;
}

// Node shows the --trace-* hint once per process, and each checked file stands for its own process.
export const printNodeWarning = (warning: NodeWarning, isHintShown: boolean) => {
  const isDeprecation = warning.type === "DeprecationWarning";
  if (
    (isDeprecation && process.noDeprecation === true) ||
    Reflect.get(process, "noProcessWarnings") === true ||
    process.env.NODE_NO_WARNINGS === "1"
  )
    return false;
  const hint = `\n(Use \`${basename(process.argv0 || "node", ".exe")} ${isDeprecation ? "--trace-deprecation" : "--trace-warnings"} ...\` to show where the warning was created)`;
  console.error(
    `(node:${process.pid}) ${warning.code === undefined ? "" : `[${warning.code}] `}${warning.type}: ${warning.message}${isHintShown ? "" : hint}`,
  );
  return true;
};
