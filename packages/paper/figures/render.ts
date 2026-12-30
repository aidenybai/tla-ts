import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { architecture, heap } from "#figures/diagrams";
import { benchmarks, proofs } from "#figures/charts";
import { editor, ledger } from "#figures/code";
import { getStyle, WIDTH } from "#figures/style";
import { orders, solid } from "#figures/timelines";
import { stateGraph } from "#figures/state-graph";

const FIGURES = [editor, stateGraph, orders, architecture, heap, ledger, benchmarks, proofs, solid];

const chrome = process.env.CHROME;
if (chrome === undefined) throw new Error("Set CHROME to the path of a Chrome or Chromium binary");
const folder = mkdtempSync(join(tmpdir(), "paper-figures-"));
const page = join(folder, "figures.html");
const sizes = FIGURES.map(
  (figure, index) => `@page figure-${index} { size: ${WIDTH}px ${figure.height}px; margin: 0; }`,
);
const sections = FIGURES.map(
  (figure, index) =>
    `<section style="page: figure-${index}; height: ${figure.height}px">${figure.html}</section>`,
);
writeFileSync(
  page,
  `<!doctype html><meta charset="utf-8"><style>${getStyle()}${sizes.join("")}</style>${sections.join("")}`,
);
execFileSync(chrome, [
  "--headless",
  "--disable-gpu",
  "--allow-file-access-from-files",
  "--no-pdf-header-footer",
  `--user-data-dir=${join(folder, "profile")}`,
  `--print-to-pdf=${join(import.meta.dirname, "figures.pdf")}`,
  `file://${page}`,
]);
rmSync(folder, { recursive: true });
