import { expect, it } from "vite-plus/test";
import { getInlineEntries, getPageScripts } from "../../src/typescript/spec/page";
import { print } from "./web-harness";

// https://www.rfc-editor.org/rfc/rfc8949#appendix-A
it("writes CBOR in the shortest form", async () => {
  const cases = [
    ["CborHead(0, 23)", "<<23>>"],
    ["CborHead(0, 24)", "<<24, 24>>"],
    ["CborHead(0, 1000)", "<<25, 3, 232>>"],
    ["CborBytes(<<1, 2, 3, 4>>)", "<<68, 1, 2, 3, 4>>"],
    ['CborText(N("IETF"))', "<<100, 73, 69, 84, 70>>"],
    ["CborMap(<<CborHead(0, 1) \\o CborHead(0, 2)>>)", "<<161, 1, 2>>"],
    ["CborBool(FALSE)", "<<244>>"],
  ];
  expect(
    await print(
      cases.map((entry) => entry[0]),
      { isNative: true },
    ),
  ).toEqual(cases.map((entry) => entry[1]));
});

it("reads base64url without padding only", async () => {
  expect(
    await print(
      ["AQID", "-_8", "+/8", "A", "AQ=="].map((text) => `AuthnDecoded(N("${text}"))`),
      { isNative: true },
    ),
  ).toEqual(["<<1, 2, 3>>", "<<251, 255>>", "Absent", "Absent", "Absent"]);
});

// https://www.w3.org/TR/payment-request/#dfn-valid-decimal-monetary-value
it("knows a valid monetary value", async () => {
  expect(
    await print(
      ["1", "-10.50", ".5", "1.", "1,5", "", "-"].map((text) => `PayIsDecimal(N("${text}"))`),
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE", "FALSE", "FALSE", "FALSE", "FALSE", "FALSE"]);
});

it("resolves an address of a provider's file within the provider's origin", async () => {
  const base = 'WebParseUrl(N("https://provider.example/fedcm/config.json"), Empty).url';
  expect(
    await print(
      ["/token", "https://provider.example/a", "https://other.example/token"].map(
        (text) => `IdpManifest(${base}, N("${text}")) # Absent`,
      ),
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE", "FALSE"]);
});

it("compiles a long file with module syntax as a module", () => {
  const filler = `// ${"x".repeat(30_000)}\n`;
  const getKinds = (source: string, name = "long.js") =>
    getPageScripts({
      url: "https://example.com/",
      source: `<script type="module" src="/${name}"></script>`,
      resources: [{ url: "https://example.com/long.js", type: "text/javascript", source }],
    })
      .filter((script) => script.url === "https://example.com/long.js")
      .map((script) => script.isModule);
  expect(getKinds(`${filler}export const value = 1;`)).toEqual([false, true]);
  expect(getKinds(`${filler}const value = 1;`)).toEqual([false, true]);
  expect(getKinds(`${filler}const value = 1;`, "short.js")).toEqual([false]);
});

it("keeps a learned script that a file of the page has too", () => {
  const page = {
    url: "https://example.com/",
    source: "",
    resources: [{ url: "https://example.com/a.js", type: "text/javascript", source: "run()" }],
  };
  const entry = { kind: "rejected", source: "run()", isModule: false } as const;
  expect(getInlineEntries(page, [entry], [])).toEqual([]);
  expect(
    getInlineEntries(page, [entry], [{ kind: "agent", source: "run()", isModule: false }]),
  ).toEqual([entry]);
});

// https://www.w3.org/TR/secure-payment-confirmation/#sctn-steps-to-validate-payment-method-data
it("tells a domain from other relying party identifiers", async () => {
  expect(
    await print(
      ["example.com", "localhost", "127.0.0.1", "a..b", "domain with spaces.com"].map(
        (text) => `SpcIsDomain(N("${text}"))`,
      ),
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE", "FALSE", "FALSE", "FALSE"]);
});

it("writes the payment member of client data without the members it lacks", async () => {
  const pairs = '<<<<N("rpId"), SpcQuoted(<<97, 34>>)>>, <<N("payeeName"), SpcOf(Absent)>>>>';
  const text = JSON.stringify(',"payment":{"rpId":"a\\""}');
  expect(await print([`SpcPart(${pairs}) = N(${text})`], { isNative: true })).toEqual(["TRUE"]);
});
