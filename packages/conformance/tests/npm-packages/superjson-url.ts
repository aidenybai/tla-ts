import { parse, stringify } from "superjson";

let page = new URL("https://example.com/a");

export const visit = (path: "/b" | "/c d" | "?q=1") => {
  page = new URL(path, page);
};

export const isPageKept = () => {
  const read = parse<URL>(stringify(page));
  return read instanceof URL && read.href === page.href;
};
