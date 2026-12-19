import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const nodeModulesDir = process.env.PDFKIT_NODE_MODULES;
const packageJsonPath = nodeModulesDir ? join(nodeModulesDir, "pdfkit/package.json") : "";
if (!packageJsonPath || !existsSync(packageJsonPath)) {
  console.error("Set PDFKIT_NODE_MODULES to a node_modules containing pdfkit@0.21.0");
  process.exit(1);
}
const installedVersion = JSON.parse(readFileSync(packageJsonPath, "utf8")).version;
if (installedVersion !== "0.21.0") {
  console.error(`Expected pdfkit@0.21.0, found ${installedVersion}`);
  process.exit(1);
}

const lab = mkdtempSync(join(tmpdir(), "pdfkit-font-name-repro-"));
symlinkSync(resolve(nodeModulesDir), join(lab, "node_modules"), "dir");
writeFileSync(
  join(lab, "check.mjs"),
  `import { createRequire } from "node:module";
import { readFileSync } from "node:fs";

const require = createRequire(import.meta.url);
const PDFDocument = require("pdfkit");
const font = Buffer.from(readFileSync("/usr/share/fonts/truetype/dejavu/DejaVuSansMono.ttf"));
const tableCount = font.readUInt16BE(4);
let nameOffset = -1;
for (let index = 0; index < tableCount; index++) {
  const record = 12 + index * 16;
  if (font.toString("ascii", record, record + 4) === "name") {
    nameOffset = font.readUInt32BE(record + 8);
    break;
  }
}
const recordCount = font.readUInt16BE(nameOffset + 2);
const stringOffset = font.readUInt16BE(nameOffset + 4);
const targets = [];
for (let index = 0; index < recordCount; index++) {
  const record = nameOffset + 6 + index * 12;
  if (font.readUInt16BE(record + 6) !== 6) continue;
  targets.push({
    platformId: font.readUInt16BE(record),
    originalLength: font.readUInt16BE(record + 8),
    offset: nameOffset + stringOffset + font.readUInt16BE(record + 10),
  });
}
if (targets.length === 0) throw new Error("PostScript name not found");
const injectedName = "X\\n/Flags\\n99999";
for (const target of targets) {
  const isUtf16 = target.platformId === 0 || target.platformId === 3;
  const byteLength = isUtf16 ? injectedName.length * 2 : injectedName.length;
  if (byteLength !== target.originalLength) {
    throw new Error("payload length " + byteLength + " must match " + target.originalLength);
  }
  if (isUtf16) {
    for (let index = 0; index < injectedName.length; index++) {
      font.writeUInt16BE(injectedName.charCodeAt(index), target.offset + index * 2);
    }
  } else {
    font.write(injectedName, target.offset, injectedName.length, "latin1");
  }
}

const doc = new PDFDocument({ autoFirstPage: true });
const chunks = [];
doc.on("data", (chunk) => chunks.push(chunk));
const finished = new Promise((resolveEnd) => doc.on("end", resolveEnd));
doc.registerFont("Evil", font);
doc.font("Evil").fontSize(24).text("Hello from PDFKit", 50, 50);
doc.end();
await finished;
const pdf = Buffer.concat(chunks);
const lines = pdf.toString("latin1").split(/\\r?\\n/);
const descriptor = lines.indexOf("/Type /FontDescriptor");
const injectedKey = lines.indexOf("/Flags");
console.log("generated_pdf_bytes=" + pdf.length);
console.log("postscript_name=" + JSON.stringify(injectedName));
console.log("font_descriptor_excerpt=");
console.log(lines.slice(descriptor - 1, descriptor + 12).join("\\n"));
console.log("injected_flags_line_index=" + injectedKey);
`,
);

const child = spawn(process.execPath, [join(lab, "check.mjs")], {
  cwd: lab,
  env: { ...process.env, NODE_ENV: "production" },
  stdio: ["ignore", "pipe", "pipe"],
});
let output = "";
child.stdout.on("data", (chunk) => {
  output += chunk;
});
child.stderr.on("data", (chunk) => {
  output += chunk;
});
const exitCode = await new Promise((resolveExit) => {
  child.once("exit", (code) => resolveExit(code ?? 1));
});
rmSync(lab, { recursive: true, force: true });
process.stdout.write(output);
process.exit(exitCode);
