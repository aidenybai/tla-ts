import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const HOME = 'WebParseUrl(N("https://example.com/shop/"), Empty).url';

const getWell = (manifest: object, identity = "Absent") =>
  `GateIsWell([url |-> Absent, identity |-> ${identity}], ParseJSON(N(${JSON.stringify(JSON.stringify(manifest))})), ${HOME})`;

// https://wicg.github.io/install-element/
it("tells which manifests describe an application that can be installed", async () => {
  const manifest = {
    id: "/app",
    start_url: "/",
    name: "Shop",
    icons: [{ src: "icon.png", purpose: "maskable any" }],
  };
  const identity = 'WebParseUrl(N("https://example.com/other"), Empty).url';
  expect(
    await print(
      [
        getWell(manifest),
        getWell({ ...manifest, id: undefined }),
        getWell({ ...manifest, start_url: "https://other.example/" }),
        getWell({ ...manifest, name: " " }),
        getWell({ ...manifest, name: " ", short_name: "Shop" }),
        getWell({ ...manifest, icons: [{ src: "icon.png", purpose: "monochrome" }] }),
        getWell({ ...manifest, icons: "icon.png" }),
        getWell({ ...manifest, id: 7 }),
        getWell(manifest, identity),
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE", "FALSE", "FALSE", "FALSE", "TRUE", "FALSE", "FALSE", "FALSE", "FALSE"]);
});

// https://wicg.github.io/js-self-profiling/#document-policy
it("reads from a response whether its page may profile", async () => {
  const getPolicy = (text: string) => `ProfIsAllowed(<<<<N("document-policy"), N("${text}")>>>>)`;
  expect(
    await print(
      [
        "ProfIsAllowed(<<>>)",
        getPolicy("js-profiling"),
        getPolicy("js-profiling=?0"),
        getPolicy("other, js-profiling=?1;report-to=main"),
        getPolicy("js-profiling-mode=lazy"),
        getPolicy("js-profiling, js-profiling-mode=unknown"),
      ],
      { isNative: true },
    ),
  ).toEqual(["FALSE", "TRUE", "FALSE", "TRUE", "TRUE", "FALSE"]);
});

it("finds where the parameters of a function's text start", async () => {
  const sources = [
    "function name(value) {}",
    "get size() { return f(1); }",
    '["a(" + b[0]](value) {}',
    "/* ( */ name(value) {}",
  ];
  expect(
    await print(
      sources.map((source) => `ProfHead(N(${JSON.stringify(source)}), 1, 0)`),
      { isNative: true },
    ),
  ).toEqual(
    sources.map((source) =>
      String(source.lastIndexOf(source.includes("value") ? "(value" : "()") + 1),
    ),
  );
});

// https://wicg.github.io/portals/#csp
it("holds a portal to the directives for portals, then to those for what a page fetches ahead", async () => {
  expect(
    await print(
      [
        'CspDirectiveOf(N("portal")) = N("portal-src")',
        'CspFallbacks(N("portal-src")) = <<N("portal-src"), N("prefetch-src"), N("default-src")>>',
      ],
      { isNative: true },
    ),
  ).toEqual(["TRUE", "TRUE"]);
});
