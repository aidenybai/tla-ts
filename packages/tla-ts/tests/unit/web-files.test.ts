import { describe, expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const getUnits = (text: string) => `N("${text}")`;

const getCeiling = (header: string) =>
  `TroveCeiling(<<<<N("cross-origin-storage-allow-origin"), ${getUnits(header)}>>>>)`;

const getAsked = (origins: string) =>
  `LET got == TroveAsked("origins" :> ${origins}) IN <<got.ok, [i \\in DOMAIN got.asked |-> got.asked[i].origin]>>`;

const getSequence = (values: readonly string[]) =>
  `[type |-> "sequence", items |-> <<${values.map((value) => `Str(N("${value}"))`).join(", ")}>>]`;

const getAccepted = (type: string, suffixes: readonly string[]) =>
  `PickIsAccepted(<<Str(N("${type}")), ${getSequence(suffixes)}>>)`;

describe.each([
  { title: "native operators", isNative: true },
  { title: "the specification", isNative: false },
])("files with $title", (mode) => {
  // https://wicg.github.io/cross-origin-storage/
  it("reads who may share a page's stored files", async () => {
    const cases: readonly (readonly [string, string])[] = [
      [
        getCeiling("https://a.test, https://b.test:8443"),
        '<<"https://a.test", "https://b.test:8443">>',
      ],
      [getCeiling("https://a.test, nonsense"), "<<>>"],
      [getCeiling("http://a.test"), "<<>>"],
      [getAsked('Str(N("*"))'), "<<TRUE, <<>>>>"],
      [getAsked('Str(N("https://a.test"))'), '<<TRUE, <<"https://a.test">>>>'],
      [
        getAsked(getSequence(["https://a.test", "https://a.test"])),
        '<<TRUE, <<"https://a.test">>>>',
      ],
      [getAsked(getSequence(["*"])), "<<FALSE, <<>>>>"],
    ];
    expect(
      await print(
        cases.map(
          (entry) =>
            `(${entry[0]}) = ${entry[1].replaceAll(/"([^"]+)"/g, (_text, units: string) => getUnits(units))}`,
        ),
        mode.isNative,
      ),
    ).toEqual(cases.map(() => "TRUE"));
  });

  // https://wicg.github.io/file-system-access/#process-accept-types
  it("checks the types and suffixes of a file picker", async () => {
    const cases: readonly (readonly [string, string])[] = [
      [getAccepted("text/plain", [".txt"]), "TRUE"],
      [getAccepted(" image/* ", [".jpg", ".tar.gz"]), "TRUE"],
      [getAccepted("text/plain;charset=utf-8", [".txt"]), "FALSE"],
      [getAccepted("text", [".txt"]), "FALSE"],
      [getAccepted("text/plain", ["txt"]), "FALSE"],
      [getAccepted("text/plain", [".txt."]), "FALSE"],
      [getAccepted("text/plain", [".abcdefghijklmnop"]), "FALSE"],
    ];
    expect(
      await print(
        cases.map((entry) => entry[0]),
        mode.isNative,
      ),
    ).toEqual(cases.map((entry) => entry[1]));
  });
});
