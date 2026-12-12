export const BOOK_ROUTE = "/book";

interface BookGroup {
  title: string;
  slugs: string[];
}

export const BOOK_GROUPS: BookGroup[] = [
  { title: "Start here", slugs: ["introduction", "installation", "quickstart", "concepts"] },
  {
    title: "Checking TypeScript",
    slugs: [
      "state-and-actions",
      "invariants",
      "types-and-bounds",
      "temporal-properties",
      "reading-a-failure",
      "separate-models",
      "limits",
    ],
  },
  { title: "TLA+", slugs: ["checking-tla", "proving", "tlc-compatibility"] },
  { title: "Guides", slugs: ["coding-agents", "finding-a-race", "continuous-integration"] },
  { title: "Reference", slugs: ["cli", "api", "errors", "glossary"] },
  { title: "Project", slugs: ["how-it-works", "benchmarks", "contributing"] },
];

export const BOOK_SLUGS = BOOK_GROUPS.flatMap((group) => group.slugs);

export const getBookSlug = (route: string) =>
  route === BOOK_ROUTE ? BOOK_SLUGS[0] : route.slice(BOOK_ROUTE.length + 1);

export const getBookRoute = (slug: string) =>
  slug === BOOK_SLUGS[0] ? BOOK_ROUTE : `${BOOK_ROUTE}/${slug}`;
