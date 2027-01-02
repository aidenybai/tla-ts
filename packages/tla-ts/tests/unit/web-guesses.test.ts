import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const ELEMENT = `[type |-> "object", id |-> 1]`;
const PAGE = `[type |-> "object", id |-> 2]`;

interface Loader {
  kind: string;
  local: string;
  attributes: Record<string, string>;
}

const inPage = (loader: Loader, charset: string, expression: string) => {
  const attributes = Object.entries(loader.attributes).map(
    (attribute) => `WebAttr(Null, Null, N("${attribute[0]}"), ${attribute[1]})`,
  );
  const element = `[slots |-> [iface |-> "${loader.kind}", ns |-> WebHtmlNamespace, local |-> N("${loader.local}"), attrs |-> <<${attributes.join(", ")}>>, parent |-> Null, next |-> Null, first |-> Null, doc |-> ${PAGE}]]`;
  const page = `[slots |-> [iface |-> "Document", contentType |-> N("text/html"), type |-> "html", url |-> N("http://a.test/x"), charset |-> "${charset}"]]`;
  const agent = `[slots |-> [time |-> PosZero]]`;
  return `LET s == [realmId |-> 1, realms |-> <<[intrinsics |-> [WebAgent |-> 3]]>>, objs |-> PackHeap(<<${element}, ${page}, ${agent}>>)] IN ${expression}`;
};

// https://html.spec.whatwg.org/multipage/semantics.html#dom-base-href
it("writes the query of a base element's address in its document's encoding", async () => {
  const base = {
    kind: "HTMLBaseElement",
    local: "base",
    attributes: { href: "<<63, 229>>" },
  };
  expect(
    await print(
      ["UTF-8", "windows-1252"].map((charset) =>
        inPage(
          base,
          charset,
          `LET href == Val(HTMLBaseElement_get_href(s, ${ELEMENT})).value IN <<href = N("http://a.test/x?%C3%A5"), href = N("http://a.test/x?%E5")>>`,
        ),
      ),
      { isNative: false },
    ),
  ).toEqual(["<<TRUE, FALSE>>", "<<FALSE, TRUE>>"]);
});

// https://html.spec.whatwg.org/multipage/parsing.html#speculative-html-parsing
it("guesses the files that the markup after a blocking script loads", async () => {
  const source = `N("file")`;
  const script = { kind: "HTMLScriptElement", local: "script" };
  const image = { kind: "HTMLImageElement", local: "img" };
  const loaders: Loader[] = [
    { ...script, attributes: { src: source } },
    { ...script, attributes: { src: source, type: `N("module")` } },
    { ...script, attributes: { src: source, nomodule: "<<>>" } },
    { ...script, attributes: { src: source, type: `N("text/plain")` } },
    { ...script, attributes: {} },
    { ...image, attributes: { src: source } },
    { ...image, attributes: { src: source, loading: `N("lazy")` } },
    { kind: "HTMLDivElement", local: "div", attributes: { src: source } },
  ];
  expect(
    await print(
      loaders.map((loader) =>
        inPage(
          loader,
          "UTF-8",
          `LET kind == GuessKind(s, ${ELEMENT}) guess == GuessScript(s, ${ELEMENT}) IN IF kind # "script" THEN kind ELSE IF guess = Absent THEN "no file" ELSE IF guess.href = ${source} THEN "file" ELSE "other"`,
        ),
      ),
      { isNative: false },
    ),
  ).toEqual([
    '"file"',
    '"file"',
    '"no file"',
    '"no file"',
    '"no file"',
    '"image"',
    '"none"',
    '"none"',
  ]);
});
