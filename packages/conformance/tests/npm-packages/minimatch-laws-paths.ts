import "#fixed-host";
import { filter, match, Minimatch, minimatch } from "minimatch";
import { TLA } from "tla";

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (minimatch(`v${count}.ts`, "*.ts") &&
      !minimatch(`v${count}.ts`, "*.js") &&
      !minimatch(`src/v${count}.ts`, "*.ts")),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (minimatch(`src/v${count}/index.ts`, "src/*/*.ts") &&
      !minimatch(`src/v${count}/index.ts`, "src/*.ts")),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (minimatch(`src/v${count}/a/index.ts`, "src/**/*.ts") &&
      minimatch(`src/v${count}.ts`, "src/**/*.ts") &&
      !minimatch(`lib/v${count}.ts`, "src/**/*.ts")),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (minimatch(`src/v${count}/index.ts`, "**") && !minimatch(`src/.v${count}/index.ts`, "**")),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (minimatch(`v${count}`, "v?") === count < 10 &&
      minimatch(`v${count}`, "v??") === (count >= 10 && count < 100)),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (minimatch(`v${count}`, "v[0-9]*") &&
      !minimatch(`v${count}`, "v[!0-9]*") &&
      minimatch(`v${count}`, "v[[:digit:]]*")),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (!minimatch(`.v${count}`, "*") &&
      minimatch(`.v${count}`, ".*") &&
      minimatch(`.v${count}`, "*", { dot: true })),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (minimatch(`src/v${count}`, "src/v" + "*") &&
      !minimatch(`src/v${count}`, "src/v*/") &&
      minimatch(`src/v${count}/`, "src/v*/")),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (match([`a${count}.ts`, `b${count}.js`], "*.ts").join() === `a${count}.ts` &&
      match([`a${count}.ts`], "*.js").length === 0),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 || [`a${count}.ts`, `b${count}.js`].filter(filter("*.js")).join() === `b${count}.js`,
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (new Minimatch("a/**/b").match(`a/x/${count}/b`) &&
      !new Minimatch("a/**/b").match(`a/x/${count}/c`)),
);
