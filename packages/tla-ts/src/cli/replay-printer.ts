import { getJavaHashCode } from "../java-hash";
import type { MessagePrinter } from "../tlc/messages";

const DATES = /\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}/g;

export const createReplayPrinter = (printer: MessagePrinter) => {
  const hashes: number[] = [];
  const lengths: number[] = [];
  let position = 0;
  const isRepeated = (text: string) => {
    const hash = getJavaHashCode(text);
    if (position < hashes.length) {
      if (hashes[position] === hash && lengths[position] === text.length) {
        position++;
        return true;
      }
      hashes.length = position;
      lengths.length = position;
    }
    hashes.push(hash);
    lengths.push(text.length);
    position++;
    return false;
  };
  return {
    printer: {
      ...printer,
      print: (code, level, text) => {
        if (!isRepeated(`${code}:${level}:${text.replace(DATES, "")}`)) {
          printer.print(code, level, text);
        }
      },
      printOutput: (text) => {
        if (!isRepeated(text)) printer.printOutput(text);
      },
    } satisfies MessagePrinter,
    isRepeating: () => position < hashes.length,
    restart: () => {
      position = 0;
    },
  };
};
