import { describe, expect, it } from "vite-plus/test";
import { createReplayPrinter } from "../../src/cli/replay-printer";
import { MESSAGE_CODE, MESSAGE_LEVEL } from "../../src/tlc/messages";

const createRecorder = () => {
  const lines: string[] = [];
  const replay = createReplayPrinter({
    isTool: false,
    isDiffTrace: false,
    version: "master",
    print: (_code, _level, text) => lines.push(text),
    printOutput: (text) => lines.push(text),
  });
  const printRun = (texts: string[]) => {
    replay.restart();
    for (const text of texts) replay.printer.printOutput(text);
  };
  return { lines, replay, printRun };
};

describe("a printer that runs again", () => {
  it("prints only what the earlier run didn't reach", () => {
    const recorder = createRecorder();
    recorder.printRun(["one", "two"]);
    recorder.printRun(["one", "two", "three"]);
    recorder.printRun(["one", "two", "three", "four"]);
    expect(recorder.lines).toEqual(["one", "two", "three", "four"]);
  });

  it("prints everything from the first difference on", () => {
    const recorder = createRecorder();
    recorder.printRun(["one", "two", "three"]);
    recorder.printRun(["one", "other", "three", "four"]);
    recorder.printRun(["one", "other", "three", "four", "five"]);
    expect(recorder.lines).toEqual(["one", "two", "three", "other", "three", "four", "five"]);
  });

  it("ignores the date in one of TLC's messages, but not in the program's own output", () => {
    const recorder = createRecorder();
    for (const second of ["01", "02"]) {
      recorder.replay.restart();
      recorder.replay.printer.print(
        MESSAGE_CODE.starting,
        MESSAGE_LEVEL.none,
        `Starting... (2026-12-27 10:00:${second})`,
      );
    }
    expect(recorder.lines).toEqual(["Starting... (2026-12-27 10:00:01)"]);
    const other = createRecorder();
    other.printRun(["2026-12-27 10:00:01"]);
    other.printRun(["2026-12-27 10:00:02"]);
    expect(other.lines).toEqual(["2026-12-27 10:00:01", "2026-12-27 10:00:02"]);
  });

  it("repeats until the run passes the end of the earlier one", () => {
    const recorder = createRecorder();
    recorder.printRun(["one", "two"]);
    expect(recorder.replay.isRepeating()).toBe(false);
    recorder.printRun(["one"]);
    expect(recorder.replay.isRepeating()).toBe(true);
    recorder.replay.printer.printOutput("two");
    expect(recorder.replay.isRepeating()).toBe(false);
  });
});
