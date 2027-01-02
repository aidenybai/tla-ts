import { expect, it } from "vite-plus/test";
import { getPageDefinitions } from "../../src/typescript/spec/page";

const getResource = (source: string) => {
  const page = {
    url: "https://page.test/",
    source: "",
    resources: [{ url: "https://page.test/script.js", type: "text/javascript", source }],
  };
  const definitions = getPageDefinitions(page, []);
  return definitions.map((definition) => definition.text).join("\n");
};

// https://w3c.github.io/resource-timing/#dom-performanceresourcetiming-encodedbodysize counts octets.
it("tells the size of a long script instead of its text", () => {
  expect(getResource(`// ${"é".repeat(20_000)}`)).toMatch(/text \|-> Absent, size \|-> 40003,/);
  expect(getResource("// é")).toMatch(/text \|-> [^,]+.*, size \|-> Absent,/);
});
