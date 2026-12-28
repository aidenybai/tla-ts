import "#fixed-host";
import { defaults, match, minimatch } from "minimatch";
import { TLA } from "tla";

type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (minimatch(`v${count}.md`, "#*") === false &&
      minimatch(`#v${count}`, "#*", { nocomment: true })),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (!minimatch(`v${count}.md`, "!*.md") &&
      minimatch(`v${count}.md`, "!*.ts") &&
      minimatch(`!v${count}`, "!v*", { nonegate: true })),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (minimatch(`v${count}.md`, "!*.md", { flipNegate: true }) &&
      !minimatch(`v${count}.md`, "!*.ts", { flipNegate: true })),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (!minimatch(`V${count}`, "v*") &&
      minimatch(`V${count}`, "v*", { nocase: true }) &&
      minimatch(`src/V${count}`, "src/v*", { nocase: true, nocaseMagicOnly: true })),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (!minimatch(`src/v${count}.ts`, "*.ts") &&
      minimatch(`src/v${count}.ts`, "*.ts", { matchBase: true })),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (!minimatch(`a/v${count}/b`, "a/**", { noglobstar: true }) &&
      minimatch(`a/v${count}`, "a/**", { noglobstar: true })),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (!minimatch(`a/v${count}`, "a/*/c") && minimatch(`a/v${count}`, "a/*/c", { partial: true })),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (minimatch(`a\\v${count}`, "a/*", { platform: "win32" }) &&
      !minimatch(`a\\v${count}`, "a/*", { platform: "linux" })),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    minimatch(`a\\v${count}`, "a\\*", { platform: "win32", windowsPathsNoEscape: true }),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (minimatch(`a//v${count}`, "a/*") &&
      !minimatch(`a//v${count}`, "a/*", { preserveMultipleSlashes: true })),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    [0, 1, 2].every(
      (optimizationLevel) =>
        minimatch(`a/v${count}/c`, "a/x/../*/c", { optimizationLevel }) === optimizationLevel > 0,
    ),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (match([`v${count}`], "w*").length === 0 &&
      match([`v${count}`], "w*", { nonull: true }).join() === "w*"),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (minimatch.defaults({ dot: true })(`.v${count}`, "*") &&
      defaults({ nocase: true }).match([`V${count}`], "v*").length === 1),
);

TLA.forall(
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  (tens: Digit, ones: Digit) => {
    const name = `v${tens * 10 + ones}`;
    return (
      minimatch(`{${name}}`, "{v*}", { nobrace: true }) &&
      minimatch(name, "{v,w}*") &&
      !minimatch(name, "{v,w}*", { nobrace: true })
    );
  },
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (!minimatch(`cafe\u0301${count}`, "caf\u00e9*") &&
      minimatch(`cafe\u0301${count}`, "caf\u00e9*", { normalize: true })),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (minimatch(`a\\v${count}`, "a\\*", { platform: "win32", allowWindowsEscape: false }) &&
      !minimatch(`a\\v${count}`, "a\\*", { platform: "win32", allowWindowsEscape: true })),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    [true, false].every((windowsNoMagicRoot) =>
      minimatch(`c:/V${count}`, "C:/v*", { platform: "win32", nocase: true, windowsNoMagicRoot }),
    ),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    [1, 2].every(
      (maxGlobstarRecursion) =>
        minimatch(`a/v${count}/b/x/c/d`, "a/**/b/**/c/**/d", { maxGlobstarRecursion }) ===
        maxGlobstarRecursion > 1,
    ),
);

TLA.forall(
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  (tens: Digit, ones: Digit) => {
    const name = `v${tens * 10 + ones}`;
    return (
      minimatch(`${name}.txt`, "v*.{md,txt}") &&
      !minimatch(`${name}.txt`, "v*.{md,txt}", { braceExpandMax: 1 }) &&
      minimatch(`${name}.md`, "v*.{md,txt}", { braceExpandMax: 1 })
    );
  },
);
