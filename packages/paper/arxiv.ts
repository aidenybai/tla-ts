import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const SOURCES = ["paper.tex", "generated.tex", "llncs.cls", "figures/figures.pdf"];
const PDFLATEX = ["-interaction=nonstopmode", "-halt-on-error", "paper.tex"];

const folder = mkdtempSync(join(tmpdir(), "paper-arxiv-"));
const draft = join(folder, "draft");
const clean = join(folder, "clean");
const output = join(import.meta.dirname, "dist");
const archive = join(output, "tla-ts-arxiv.tar.gz");
mkdirSync(clean, { recursive: true });
mkdirSync(output, { recursive: true });

for (const file of [...SOURCES, "references.bib", "splncs04.bst"])
  cpSync(join(import.meta.dirname, file), join(draft, file));
execFileSync("pdflatex", PDFLATEX, { cwd: draft, encoding: "utf8" });
execFileSync("bibtex", ["paper"], { cwd: draft, encoding: "utf8" });
execFileSync("tar", ["--no-xattrs", "-czf", archive, ...SOURCES, "paper.bbl"], {
  cwd: draft,
  env: { ...process.env, COPYFILE_DISABLE: "1" },
});

execFileSync("tar", ["-xzf", archive], { cwd: clean });
for (let pass = 0; pass < 3; pass++)
  execFileSync("pdflatex", PDFLATEX, { cwd: clean, encoding: "utf8" });
const warnings = readFileSync(join(clean, "paper.log"), "utf8").match(
  /^LaTeX (Font )?Warning: .*(undefined|multiply defined|Rerun|not available).*$/gm,
);
if (warnings !== null) throw new Error(`The clean build has warnings:\n${warnings.join("\n")}`);
cpSync(join(clean, "paper.pdf"), join(output, "tla-ts-arxiv.pdf"));
rmSync(folder, { recursive: true });

console.log(`wrote ${archive}`);
if (readFileSync(join(import.meta.dirname, "paper.tex"), "utf8").includes("{\\zenodoDOI}{TODO}"))
  console.warn("Do not submit yet: \\zenodoDOI is still TODO in paper.tex");
