import "#fixed-host";
import { braceExpand, escape, GLOBSTAR, Minimatch, minimatch, sep, unescape } from "minimatch";
import { TLA } from "tla";

type Digit = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9;

TLA.forall(
  TLA.values(0, 7, 10, 123),
  (count: number) =>
    count < 0 ||
    (unescape(escape(`[v${count}]*`)) === `[v${count}]*` &&
      unescape(escape(`(v${count})`, { magicalBraces: true }), { magicalBraces: true }) ===
        `(v${count})`),
);

TLA.forall(
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  (tens: Digit, ones: Digit) => {
    const count = tens * 10 + ones;
    return (
      minimatch(`[v${count}]*`, escape(`[v${count}]*`)) && !minimatch(`v`, escape(`[v${count}]*`))
    );
  },
);

TLA.forall(
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  (tens: Digit, ones: Digit) => {
    const count = tens * 10 + ones;
    return (
      braceExpand(`v${count}.{md,txt}`).join() === `v${count}.md,v${count}.txt` &&
      braceExpand(`{1..${count + 1}}`).length === count + 1
    );
  },
);

TLA.forall(
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  (tens: Digit, ones: Digit) => {
    const count = tens * 10 + ones;
    return (
      minimatch(`v${count}`, `v{0..${count}}`) && !minimatch(`v${count + 1}`, `v{0..${count}}`)
    );
  },
);

TLA.forall(
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  (tens: Digit, ones: Digit) => {
    const count = tens * 10 + ones;
    return (
      minimatch(`v${count}.md`, "v+([0-9]).@(md|txt)") &&
      !minimatch(`v${count}.md`, "v!([0-9]*).md") &&
      minimatch(`v${count}`, "v?([0-9])*([0-9])")
    );
  },
);

TLA.forall(
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  (tens: Digit, ones: Digit) => {
    const count = tens * 10 + ones;
    return (
      !minimatch(`v${count}`, "v+([0-9])", { noext: true }) &&
      minimatch(`v+${ones}`, "v+[0-9]", { noext: true })
    );
  },
);

TLA.forall(
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  (tens: Digit, ones: Digit) => {
    const count = tens * 10 + ones;
    return (
      new Minimatch(`v${count}`).hasMagic() === false &&
      new Minimatch(`v${count}*`).hasMagic() &&
      new Minimatch(`{v,w}${count}`, { magicalBraces: true }).hasMagic()
    );
  },
);

TLA.forall(
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  TLA.values(0, 1, 2, 3, 4, 5, 6, 7, 8, 9),
  (tens: Digit, ones: Digit) => {
    const count = tens * 10 + ones;
    return (
      new Minimatch(`a/**/v${count}`).set[0][1] === GLOBSTAR &&
      new Minimatch(`a/v${count}`).set[0].join(sep) === `a${sep}v${count}`
    );
  },
);
