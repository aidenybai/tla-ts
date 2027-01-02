import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { onTestFinished } from "vite-plus/test";
import { compilePageFile } from "../../src/cli/page";
import { prepareWebRuntime } from "../../src/compile";
import { check } from "../../src/parallel";

export const getPageResult = async (markup: string) => {
  const folder = mkdtempSync(join(tmpdir(), "web-pages-"));
  onTestFinished(() => rmSync(folder, { recursive: true }));
  const file = join(folder, "page.html");
  writeFileSync(file, `<!DOCTYPE html>\n${markup}`);
  return check(compilePageFile(await prepareWebRuntime(), file));
};

export const checkPage = async (markup: string) => {
  const result = await getPageResult(markup);
  return [result.violation?.name, result.failure?.message];
};
