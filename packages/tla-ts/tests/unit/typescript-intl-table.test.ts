import ts from "@typescript/typescript6";
import { describe, expect, it } from "vite-plus/test";
import { createNodeAgreement } from "../../src/typescript/spec/host-intl-data";
import { getHostIntl } from "../../src/typescript/spec/intl";
import { isReferenceNode } from "../../src/typescript/spec/realm";

const IS_AGREED = true;
const IS_ALONE = false;

const getIntlText = (
  source: string,
  words: string[],
  agreement?: ReturnType<typeof createNodeAgreement>,
) => {
  const sourceFile = ts.createSourceFile("spec.ts", source, ts.ScriptTarget.Latest, true);
  return getHostIntl([sourceFile], new Set(words), [], "UTC", agreement)
    .definitions.map((definition) => definition.text)
    .join("\n");
};

const getTable = (count: number, prefix = "l") => {
  const tags = Array.from(
    { length: count },
    (_value, index) =>
      `"${prefix}${[0, 1, 2, 3].map((digit) => String.fromCharCode(97 + (Math.floor(index / 26 ** digit) % 26))).join("")}"`,
  );
  const source = `const tags = [${tags.join(", ")}];\nnew Intl.NumberFormat(tags[0]).format(1);\n`;
  return getIntlText(source, ["Intl", "NumberFormat", "format"]);
};

describe("records an Intl object's answers while HostIntl's table has room for them", () => {
  it("records the host collator's ranks in literal order, including ties", () => {
    const words = ["Z", "a", "A", "ä", "a\u0308", "b", "B", "á"];
    const source = `const words = ${JSON.stringify(words)};\nnew Intl.Collator().compare(words[0], words[1]);\n`;
    const table = getIntlText(source, ["Intl", "Collator", "compare"]);
    const collator = new Intl.Collator();
    expect(Array.from(table.matchAll(/rank \|-> (\d+)/g), (match) => Number(match[1]))).toEqual(
      words.map((word) => words.filter((other) => collator.compare(other, word) < 0).length),
    );
  });

  it("records a format's answers for each locale a program may take", () => {
    const table = getTable(2);
    expect(table).toContain('"resolvedOptions"');
    expect(table).toContain('"formatToParts"');
  });

  it("records none past the bound, where the objects' options alone fill the table", () => {
    const table = getTable(5000, "en-l");
    expect(table).toContain('"resolvedOptions"');
    expect(table).not.toContain('"formatToParts"');
  });

  it("records the answers once for the locales V8 resolves to its default, as it resolves none", () => {
    const table = getTable(5000);
    expect(table).toContain("IntlDefaultLocales");
    expect(table).toContain('"formatToParts"');
  });
});

describe("formats Temporal values where another host's answers are Node's", () => {
  const getEntries = (call: string, isAgreed: boolean) => {
    const agreement = isAgreed ? createNodeAgreement("en-US") : undefined;
    const table = getIntlText(`${call};\n`, ["Temporal", "toLocaleString"], agreement);
    return table.split("\n").filter((line) => line.includes('"toLocaleString"'));
  };

  it
    .runIf(isReferenceNode() && process.versions.bun === undefined)
    .each([
      'new Temporal.PlainDate(2021, 8, 4).toLocaleString("en")',
      'new Temporal.PlainDate(2021, 8, 4).toLocaleString("en", { dateStyle: "full" })',
      'new Temporal.PlainTime(13, 5, 9).toLocaleString("en-US")',
      'new Temporal.PlainDateTime(2021, 8, 4, 13, 5).toLocaleString("en", { weekday: "long" })',
      'new Temporal.PlainYearMonth(2021, 8, "gregory").toLocaleString("en")',
      'new Temporal.PlainMonthDay(8, 4, "gregory").toLocaleString("en")',
      'Temporal.Instant.fromEpochMilliseconds(1757249109987).toLocaleString("en")',
      'Temporal.Instant.fromEpochMilliseconds(0).toZonedDateTimeISO("Asia/Tokyo").toLocaleString("en-US")',
    ])("gives Node's text of %s", (call) => {
    const entries = getEntries(call, IS_AGREED);
    expect(entries.length).toBeGreaterThan(0);
    expect(getEntries(call, IS_ALONE)).toEqual(expect.arrayContaining(entries));
  });

  it.each([
    'new Temporal.PlainTime(13, 5).toLocaleString("en", { hour12: false })',
    'new Temporal.PlainTime(13, 5).toLocaleString("en", { hour: "2-digit" })',
    'new Temporal.PlainTime(13, 5).toLocaleString("fr")',
    'new Temporal.PlainDate(2021, 8, 4).toLocaleString("en", { timeStyle: "short" })',
  ])("leaves out %s", (call) => {
    expect(getEntries(call, IS_AGREED).length).toBeLessThan(getEntries(call, IS_ALONE).length);
  });
});
