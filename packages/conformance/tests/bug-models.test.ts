import { join } from "node:path";
import { expect, it } from "vite-plus/test";
import { fileSystem } from "../../tla-ts/src/file-system";

it("keeps temporary checkout names out of published TLA+ source locations", () => {
  const directory = join(import.meta.dirname, "../../website/bug-models");
  const models = fileSystem.readdirSync(directory).filter((name) => name.endsWith(".json"));
  const temporary = models.filter((name) =>
    /npm-study-\w+[\\/]+model\.ts:/.test(fileSystem.readFileSync(join(directory, name), "utf8")),
  );
  expect(temporary).toEqual([]);
});
