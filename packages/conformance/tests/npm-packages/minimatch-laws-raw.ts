import "#fixed-host";
import {
  braceExpand,
  defaults,
  escape,
  filter,
  GLOBSTAR,
  match,
  Minimatch,
  minimatch,
  sep,
  unescape,
} from "minimatch/raw";
import { TLA } from "tla";

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (minimatch(`src/v${count}/index.ts`, "src/**/*.ts") &&
      !minimatch(`src/v${count}/index.ts`, "src/*.ts")),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (match([`a${count}.ts`, `b${count}.js`], "*.ts").join() === `a${count}.ts` &&
      [`a${count}.ts`, `b${count}.js`].filter(filter("*.js")).join() === `b${count}.js`),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 || (defaults({ dot: true })(`.v${count}`, "*") && !minimatch(`.v${count}`, "*")),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (new Minimatch(`a/**/b`).match(`a/x/${count}/b`) &&
      new Minimatch("a/**/b").set[0][1] === GLOBSTAR &&
      new Minimatch("a/b").set[0].join(sep) === `a${sep}b`),
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) => count < 0 || unescape(escape(`[v${count}]*`)) === `[v${count}]*`,
);

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 || braceExpand("v.{md,txt}").every((pattern) => !minimatch(`v${count}`, pattern)),
);
