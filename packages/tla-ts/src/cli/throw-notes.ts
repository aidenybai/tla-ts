import { formatString } from "../printer";
import type { ThrowListener } from "../runtime";

export const createThrowNotes = (
  thrownPrefixes: ReadonlyMap<string, string>,
  print: (note: string) => void,
) => {
  const noted = new Set<string>();
  const onThrow: ThrowListener = (binding, getText) => {
    const prefix = thrownPrefixes.get(binding);
    if (prefix === undefined || noted.has(prefix)) return;
    noted.add(prefix);
    print(formatString(`${prefix}${String(getText())}`));
  };
  return {
    onThrow,
    markPrinted: (text: string) => {
      for (const prefix of thrownPrefixes.values()) {
        if (text.startsWith(`"${prefix}`)) noted.add(prefix);
      }
    },
  };
};
