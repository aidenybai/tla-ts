import { spawnSync } from "node:child_process";
import { describe, expect, it } from "vite-plus/test";
import { createStepEngineHarness, getCounts } from "./step-engine-harness";

const checkModel = createStepEngineHarness().checkModel;

describe("replaces a match of a regular expression", () => {
  it("with its groups where a proxy is the prototype of Array.prototype, as Node does", async () => {
    const source = `Object.setPrototypeOf(Array.prototype, new Proxy({}, {}));
export const read = (text: "aXb" | "bXa") => {
  const quoted = text.replace(/(X)/, "[$1]");
  if (quoted !== text[0] + "[X]" + text[2]) throw new Error(quoted);
};
`;
    const native = await checkModel(source, "default");
    expect([native.status, native.message]).toEqual(["success", undefined]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(source, "off")));
  });
});

describe("round-trips strings with lone surrogates, NUL and over 8,192 code units natively", () => {
  const body = `let long = "y";
for (let index = 0; index < 13; index++) long = long + long;
const texts = ["", "\\u0000", "a\\u0000b", "\\uD800", "\\uDC00x", "\\u{1F600}", "\\uD83D", long + "z\\uDBFF"];
const store: Record<string, string> = {};
let previous = "";
const describe = (text: string) => {
  let total = 0;
  for (let index = 0; index < text.length; index++) total += text.charCodeAt(index) * (index + 1);
  return text.length + "/" + total;
};
const summarize = () => {
  const read = Object.keys(store).map((key) => describe(key) + "=" + describe(store[key])).join(",");
  const sorted = [...texts].sort().map(describe).join(",");
  const order = texts.map((text) => (text < texts[3] ? "<" : text > texts[3] ? ">" : "=")).join("");
  const methods = [
    texts[5].codePointAt(0),
    texts[5].charCodeAt(1),
    texts[7].slice(-2).charCodeAt(1),
    texts[2].indexOf("\\u0000"),
    texts[4].startsWith("\\uDC00"),
    \`\${texts[6]}\${texts[4]}\` === "\\u{1F600}".slice(0, 1) + "\\uDC00x",
  ].join(" ");
  return read + "|" + describe(previous) + "|" + sorted + "|" + order + "|" + methods;
};
`;
  const getSource = (expected: string) =>
    `${body}export const step = (n: 0 | 1) => {
  if (Object.keys(store).length > 0 && summarize() !== ${JSON.stringify(expected)}) throw new Error("wrong: " + summarize());
  for (let index = 0; index < texts.length; index++) store[\`\${texts[index]}\${index}\`] = texts[index] + texts[(index + 1) % texts.length];
  previous = texts[3] + texts[7] + texts[1] + n;
  previous = previous.slice(0, -1);
  return texts[n].length;
};
`;
  const node = spawnSync(
    process.execPath,
    ["--input-type=module-typescript", "-e", `${getSource("")}step(0);\nconsole.log(summarize());`],
    { encoding: "utf8" },
  ).stdout.trim();
  const SUMMARY =
    "1/48=1/0,2/98=4/586,4/591=4/221575,2/55398=3/168296,3/56716=4/449959,3/169180=3/335092,2/55465=8195/4524162350,8195/4523510045=8194/4523059320|8196/4524162289|0/0,1/0,3/391,8194/4523059320,1/55296,1/55357,2/169021,2/56560|<<<=>>><|128512 56832 56319 1 true true";

  it("agrees with Node and JS.tla without falling back", async () => {
    expect(node).toBe(SUMMARY);
    const native = await checkModel(getSource(SUMMARY), "differential");
    expect(native.status).toBe("success");
    expect(native.fallbacks).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(await checkModel(getSource(SUMMARY), "off")));
  });

  it("stops where JS.tla stops on another result", async () => {
    const source = getSource(`${SUMMARY}!`);
    const [native, interpreted] = await Promise.all([
      checkModel(source, "differential"),
      checkModel(source, "off"),
    ]);
    expect(native.message).toContain(`wrong: ${SUMMARY}`);
    expect(native.fallbacks).toEqual([]);
    expect(getCounts(native)).toEqual(getCounts(interpreted));
  });
});
