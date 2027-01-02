import { expect, it } from "vite-plus/test";
import { print } from "./web-harness";

const parse = (text: string) =>
  `CssList(CssTokensOf(N("${text}")), CssSelectorContext(CssContext))`;

const HOSTS: readonly (readonly [string, string])[] = [
  [":host", "TRUE"],
  [":host(.big)", "TRUE"],
  [":scope", "TRUE"],
  [".big", "FALSE"],
  [":host.big", "FALSE"],
  [":not(:host)", "TRUE"],
  [":not(.big)", "FALSE"],
  [":is(.big, :host)", "TRUE"],
  [":has(.big)", "FALSE"],
  [":host:has(.big)", "TRUE"],
];

it("tells which selectors may match a host in its own tree", async () => {
  const printed = await print(
    HOSTS.map((host) => `CssMayHost(${parse(host[0])})`),
    { isNative: false },
  );
  expect(printed).toEqual(HOSTS.map((host) => host[1]));
});

const PARTS: readonly (readonly [string, string, number])[] = [
  ["a::part( one   two )", "a::part(one two)", 0],
  ["a:hover::part(one)", "a:hover::part(one)", 0],
  ["a:hover::part(one):checked", "a:hover::part(one):checked", 1],
];

it("keeps the states of a part apart from those of its host", async () => {
  const printed = await print(
    PARTS.map((part) => {
      const list = parse(part[0]);
      return `<<CssSelectorText(${list}) = N("${part[1]}"), Len(CssEntry(${list}[1], <<>>, [names |-> <<>>, layer |-> 0, base |-> 0, spaces |-> <<>>, scopes |-> <<>>, queries |-> <<>>, isStarting |-> FALSE], 1).states)>>`;
    }),
    { isNative: false },
  );
  expect(printed).toEqual(PARTS.map((part) => `<<TRUE, ${part[2]}>>`));
});
